import { timingSafeEqual } from 'node:crypto';
import { env, json, orders, songSeconds, singable, STYLE_PROMPT, saveSong, alertTeam, makeWithAceStep, ID_RE } from '../lib/shared.mjs';

export const localMode = () => env('LOZEY_LOCAL') === '1';
const key = role => env('LOZEY_' + role.toUpperCase() + '_KEY');
const configured = role => /^[a-zA-Z0-9_-]{32,128}$/.test(key(role)) && key('mac') !== key('pc');
const db = () => globalThis.__LOZEY_DB;
const read = id => orders().get(id,{type:'json'});
const conflict = () => json({error:'Order changed or lease expired'},409);
async function swap(before,o) {
  const r = await db().prepare("UPDATE kv SET v=?,at=? WHERE s='lozey-orders' AND k=? AND v=?")
    .bind(JSON.stringify(o),Date.now(),o.id,before).run();
  return r.meta.changes === 1;
}
export async function enqueue(o,by,count) {
  if (!configured('mac')) return json({error:'Configure a distinct Mac key first'},503);
  const before = JSON.stringify(o);
  if (o.approvedAt) o.previousApproval = o.previousApproval || o.approvedAt;
  o.approvedBy ||= by;
  Object.assign(o,{engine:'local',approvedAt:Date.now(),status:'making',costNu:0,local:{hold:true}});
  delete o.error; delete o.falId; delete o.startedAt;
  if (o.test && JSON.parse(before).status === 'checking') {
    const r = await db().prepare("INSERT OR IGNORE INTO kv(s,k,t,v,at) VALUES('lozey-orders',?,'j',?,?)").bind(o.id,JSON.stringify(o),Date.now()).run();
    if (!r.meta.changes) return conflict();
  } else if (!await swap(before,o)) return conflict();
  const held = JSON.stringify(o);
  await count(o).catch(()=>{o.loyaltyReview=true});
  o.local={};
  return await swap(held,o) ? json(o) : conflict();
}
function eligible(o,role,now) {
  const l=o.local, age=now-o.approvedAt;
  if (!l || l.hold || l.until>now || l[role] || age>=480000) return false;
  return role==='mac' ? !l.pc : l.mac || age>=60000;
}
async function claim(role) {
  await read('init');
  const rows=await db().prepare("SELECT v FROM kv WHERE s='lozey-orders' AND json_extract(v,'$.engine')='local' AND json_extract(v,'$.status')='making' AND json_extract(v,'$.approvedAt')>? ORDER BY json_extract(v,'$.approvedAt')").bind(Date.now()-480000).all();
  for(const {v} of rows.results){
    const o=JSON.parse(v), now=Date.now();
    if(!eligible(o,role,now)) continue;
    const lease=crypto.randomUUID();
    Object.assign(o.local,{[role]:true,role,lease,until:Math.min(now+240000,o.approvedAt+480000)});
    if(await swap(v,o)) return json({job:{id:o.id,lease,lyrics:singable(o.lyrics),prompt:STYLE_PROMPT[o.sound]||STYLE_PROMPT[o.style]||STYLE_PROMPT['Rigsar pop'],duration:songSeconds(o.lyrics),seconds:Math.floor((o.local.until-now)/1000)}});
  }
  return json({job:null});
}
async function finish(o,mp3) {
  const before=JSON.stringify(o);
  try { await saveSong(o,mp3); }
  catch { o.status='failed'; o.error='Audio storage failed. Check storage before retry.'; }
  delete o.local.lease;
  if(!await swap(before,o)) return conflict();
  try {await alertTeam('Lozey '+o.id+' '+o.status+'. Check Admin.')} catch {}
  return json({status:o.status});
}
// Owner must request a single paid attempt explicitly after local exhaustion.
export async function backup(o) {
  if(!localMode() || env('LOZEY_PAID')!=='1' || !env('DEEPINFRA_API_KEY')) return json({error:'Backup disabled'},403);
  if(o.engine!=='local'||o.status!=='failed'||o.backupAttempt||o.hasAudio) return conflict();
  const before=JSON.stringify(o);
  o.costNu=5.5; o.backupAttempt=Date.now(); o.local={hold:true}; o.approvedAt=Date.now(); o.status='making';
  if(!await swap(before,o)) return conflict();
  let audio;
  try { audio=await makeWithAceStep(o); }
  catch { const pending=JSON.stringify(o); o.status='failed'; o.error='Check DeepInfra usage before further action'; await swap(pending,o); return json({error:o.error},502); }
  return finish(o,audio);
}
export async function runner(req,action) {
  const token=req.headers.get('authorization')||'';
  const role=['mac','pc'].find(r=>configured(r)&&Buffer.byteLength(token)===key(r).length+7&&timingSafeEqual(Buffer.from(token),Buffer.from('Bearer '+key(r))));
  if(!localMode()||!role||req.method!=='POST') return json({error:'Unauthorized'},401);
  if(action==='claim') return claim(role);
  if(action==='ping') return json({role});
  const id=req.headers.get('x-order');
  if(!ID_RE.test(id||'')) return conflict();
  const o=await read(id), l=o?.local;
  if(o?.engine!=='local'||o.status!=='making'||l?.hold||!l?.lease||l.role!==role||l.lease!==req.headers.get('x-lease')||l.until<=Date.now()) return conflict();
  const before=JSON.stringify(o);
  if(action==='fail'){
    delete l.lease; l.until=0;
    if(role==='pc'||!configured('pc')) {o.status='failed';o.error='Local generation failed';}
    return await swap(before,o)?json({status:o.status}):conflict();
  }
  const size=Number(req.headers.get('content-length'));
  if(action!=='complete'||!(size>=16000&&size<=12000000)) return json({error:'Invalid size'},413);
  const audio=await req.arrayBuffer(), b=new Uint8Array(audio);
  if(b.length!==size||!(b[0]===73&&b[1]===68&&b[2]===51||b[0]===255&&(b[1]&224)===224)) return json({error:'Expected MP3'},415);
  l.hold=true;
  if(l.until<=Date.now()||!await swap(before,o)) return conflict();
  return finish(o,audio);
}
