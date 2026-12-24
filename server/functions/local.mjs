import { timingSafeEqual } from 'node:crypto';
import { env, json, orders, songSeconds, singable, STYLE_PROMPT, saveSong, alertTeam, ID_RE } from '../lib/shared.mjs';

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
export async function enqueue(o,by,count,remake=null) {
  if (o.refund) return conflict();
  if (o.test && o.testDevice) {
    if (!['mac','pc'].includes(o.testDevice) || !configured(o.testDevice))
      return json({error:'Selected device is not configured'},503);
  } else if (!configured('mac')) return json({error:'Configure a distinct Mac key first'},503);
  const before = JSON.stringify(o);
  if (remake) o.remakes = [...(o.remakes || []),remake];
  if (o.approvedAt) o.previousApproval = o.previousApproval || o.approvedAt;
  if(o.status==='failed') o.retriedBy=by;
  o.approvedBy ||= by;
  Object.assign(o,{engine:'local',approvedAt:Date.now(),status:'making',costNu:o.backupAttempt?(o.backupCost?.estimateNu??null):0,local:{hold:true}});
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
  if(o.test && o.testDevice) return o.testDevice===role;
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
async function finish(o,mp3,before=JSON.stringify(o)) {
  try { await saveSong(o,mp3); }
  catch { o.status='failed'; o.error='Audio storage failed. Check storage before retry.'; }
  delete o.local.lease;
  if(!await swap(before,o)) return conflict();
  if(!o.test) try {await alertTeam(o.status==='ready' ? 'Song ready for order '+o.id+'. '+(o.wa ? 'Tell the buyer: Lozey > Orders > Send on WhatsApp.' : 'No WhatsApp number, so the buyer sees it on their order page.') : 'Lozey '+o.id+' '+o.status+'. Check Admin.')} catch {}
  return json({status:o.status});
}
// Always reserve the maximum Lozey song length at $0.001/s, even on errors.
// One atomic SQLite statement enforces both the Bhutan day and per-order lock.
const reserveMills=120, dailyMills=2000;
const dayOf=ms=>new Date(ms+21600000).toISOString().slice(0,10);
const enabled=()=>localMode() && env('LOZEY_PAID')==='1' && !!env('DEEPINFRA_API_KEY');
async function reserve(id,now) {
  await db().prepare("CREATE TABLE IF NOT EXISTS lozey_backup (id TEXT PRIMARY KEY, day TEXT NOT NULL, mills INTEGER NOT NULL)").run();
  const day=dayOf(now);
  const result=await db().prepare("INSERT OR IGNORE INTO lozey_backup(id,day,mills) SELECT ?,?,? WHERE (SELECT COALESCE(SUM(mills),0) FROM lozey_backup WHERE day=?) + ? <= ?")
    .bind(id,day,reserveMills,day,reserveMills,dailyMills).run();
  return result.meta.changes===1;
}
async function failOrder(o,message,status) {
  const before=JSON.stringify(o);
  o.status='failed'; o.error=message;
  if(!await swap(before,o)) return conflict();
  try { await alertTeam('Lozey '+o.id+' paused. '+message); } catch {}
  return json({error:message},status);
}
function exhausted(o,now) {
  const l=o.local;
  if(!l || l.hold || l.until>now || o.status!=='making') return false;
  return !!l.pc || (l.mac && !configured('pc')) || now-o.approvedAt >= (l.mac ? 360000 : 120000);
}
async function attempt(o,automatic,remake=null) {
  if (o.refund) return conflict();
  if(!enabled()) return json({error:'Backup disabled'},403);
  const now=Date.now();
  if(o.engine!=='local'||o.test||o.backupAttempt||o.hasAudio||!o.approvedAt||!ID_RE.test(o.id)||
    (automatic ? !exhausted(o,now) : o.status!=='failed')) return conflict();
  const before=JSON.stringify(o);
  if (remake) o.remakes = [...(o.remakes || []),remake];
  o.local={hold:true}; o.approvedAt=now; o.status='making';
  o.backupLock=crypto.randomUUID();
  if(!await swap(before,o)) return conflict();
  if(!await reserve(o.id,now)) return failOrder(o,'Daily budget reached or order already reserved. Check Admin.',429);
  const pending=JSON.stringify(o);
  o.backupAttempt=now; o.reservedMills=reserveMills;
  // A reservation is a cap, not an expense. Keep missing charges unresolved.
  const duration=Math.min(120,songSeconds(o.lyrics));
  const fx=Number(env('LOZEY_USD_NU'));
  o.backupCost={provider:'DeepInfra',seconds:duration,usdNu:Number.isFinite(fx)&&fx>0?fx:92.58,status:'unconfirmed'};
  o.costNu=null;
  if(!await swap(pending,o)) return conflict();
  if(dayOf(Date.now())!==dayOf(now)) return failOrder(o,'Bhutan day changed during reservation.',409);
  const persisted=JSON.stringify(o);
  let audio;
  try {
    const body={prompt:STYLE_PROMPT[o.sound]||STYLE_PROMPT[o.style]||STYLE_PROMPT['Rigsar pop'],lyrics:singable(o.lyrics),duration,response_format:'mp3'};
    const r=await fetch('https://api.deepinfra.com/v1/inference/ACE-Step/acestep-v15-xl-sft',{
      method:'POST',redirect:'error',headers:{authorization:'Bearer '+env('DEEPINFRA_API_KEY'),'content-type':'application/json'},body:JSON.stringify(body)
    });
    if(!r.ok) return failOrder(o,'DeepInfra HTTP '+r.status+'. Check billing and access. No automatic retry.',502);
    const data=await r.json();
    if(typeof data.audio!=='string') throw Error();
    let bytes;
    if(data.audio.startsWith('https://')){
      const res=await fetch(data.audio,{redirect:'error'});
      if(!res.ok) throw Error();
      bytes=new Uint8Array(await res.arrayBuffer());
    } else bytes=Buffer.from(data.audio.replace(/^data:[^,]*,/,''),'base64');
    if(bytes.length<16000||bytes.length>12000000||!(bytes[0]===73&&bytes[1]===68&&bytes[2]===51||bytes[0]===255&&(bytes[1]&224)===224)) throw Error();
    audio=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  } catch {return failOrder(o,'Check DeepInfra and usage. No automatic retry.',502);}
  const estimateUsd=duration/1000;
  o.costNu=Math.round(estimateUsd*o.backupCost.usdNu*100)/100;
  Object.assign(o.backupCost,{estimateUsd,estimateNu:o.costNu,status:'estimated'});
  return finish(o,audio,persisted);
}
export const backup=(o,remake)=>attempt(o,false,remake);
export async function tick() {
  if(!enabled()) return;
  await read('init');
  const rows=await db().prepare("SELECT v FROM kv WHERE s='lozey-orders' AND json_extract(v,'$.engine')='local' AND json_extract(v,'$.status')='making' AND json_extract(v,'$.approvedAt')>? AND json_extract(v,'$.local.hold') IS NOT 1 AND json_extract(v,'$.test') IS NOT 1 AND json_extract(v,'$.backupAttempt') IS NULL ORDER BY json_extract(v,'$.approvedAt')").bind(Date.now()-600000).all();
  for(const {v} of rows.results) {
    const o=JSON.parse(v);
    if(exhausted(o,Date.now())) {await attempt(o,true);break;}
  }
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
    if((o.testDevice||role==='pc'||!configured('pc')) && (!enabled() || o.test || o.backupAttempt)) {o.status='failed';o.error='Local generation failed';}
    return await swap(before,o)?json({status:o.status}):conflict();
  }
  const size=Number(req.headers.get('content-length'));
  if(action!=='complete'||!(size>=16000&&size<=12000000)) return json({error:'Invalid size'},413);
  const audio=await req.arrayBuffer(), b=new Uint8Array(audio);
  if(b.length!==size||!(b[0]===73&&b[1]===68&&b[2]===51||b[0]===255&&(b[1]&224)===224)) return json({error:'Expected MP3'},415);
  l.hold=true;
  if(l.until<=Date.now()||!await swap(before,o)) return conflict();
  const held=JSON.stringify(o);
  o.generatedBy=role;
  return finish(o,audio,held);
}
