// Node 22.13+ or 24. Only local SQLite, fake credentials and stubbed network responses.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../lozey-worker.mjs';
import { onRequest } from '../functions/api/[[path]].js';
import { LIVE_ORIGIN, ensureTgWebhook, connectTelegram, orders, songs, shots } from '../server/lib/shared.mjs';
import { CHUNK } from '../server/lib/store.mjs';
import { insertRecording } from '../server/lib/history.mjs';
import admin from '../server/functions/admin.mjs';

const db = new DatabaseSync(':memory:');
let checks = 0;
function check(ok, label) { if (!ok) throw Error(label); checks++; }
globalThis.fetch = async () => { throw Error('Offline only'); };
globalThis.__LOZEY_ENV = {
  ADMIN_PASSWORD:'fixture-owner', ADMIN_PASSWORD_SUS:'fixture-sus',
  ADMIN_PASSWORD_PHUNTSHO:'fixture-phuntsho', ADMIN_PASSWORD_VISI:'fixture-visi',
  ADMIN_PASSWORD_DEKU:'fixture-deku', ADMIN_PASSWORD_SAMPLE:'fixture-sample',
  LOZEY_LOCAL:'1', LOZEY_MAC_KEY:'m'.repeat(32), LOZEY_ROLES:'', TELEGRAM_BOT_TOKEN:''
};
globalThis.__LOZEY_DB = {
  prepare(sql) {
    // D1 supports numbered parameters. Bind them positionally in node:sqlite.
    const positions=[];
    const stmt=db.prepare(sql.replace(/\?(\d+)/g,(_,n)=>{positions.push(+n-1);return '?';}));
    let args=[];
    return {
      bind(...values){args=positions.length?positions.map(i=>values[i]):values;return this;},
      execute(){return {meta:{changes:Number(stmt.run(...args).changes)}};},
      async run(){return this.execute();},
      async all(){return {results:stmt.all(...args)};},
      async first(){return stmt.get(...args);}
    };
  },
  async batch(batch) {
    db.exec('BEGIN');
    try { const rows=batch.map(x=>x.execute()); db.exec('COMMIT'); return rows; }
    catch (err) { db.exec('ROLLBACK'); throw err; }
  }
};
const request=(user,data,headers={})=>admin(new Request('https://example.invalid/api/admin',{
  method:data?'POST':'GET',headers:{'x-admin-pass':'fixture-'+user,...headers},body:data?JSON.stringify(data):undefined
}));
const read=id=>orders().get(id,{type:'json'});
const api = (action, ids='') => request('owner',{action,ids});
const audit = async ids => (await api('history-check',ids)).json();
const PAGES = 'https://lozey.pages.dev', PREVIEW = 'https://version-lozey.samdhen.workers.dev';
const cf = { DB:globalThis.__LOZEY_DB, ...globalThis.__LOZEY_ENV, ASSETS:{fetch:async()=>new Response(null,{status:200})} };
const waits = [], ctx = {waitUntil:p=>waits.push(p)};
const visit = (origin,path,method='GET') => worker.fetch(new Request(origin+path,{method}),cf,ctx);
const old = (path, method='GET', headers={}) => onRequest({request:new Request(PAGES+path,{method,headers}), env:cf});

for (const host of [PREVIEW, PAGES, 'https://lozey.netlify.app', 'https://lozey.example.invalid']) {
  for (const path of ['/api/admin','/api/telegram','/api/orders','/api/make?runner=claim']) {
    check((await visit(host,path,'POST')).status===403,'no writes on '+host+path);
  }
  check((await visit(host,'/api/orders?id=LZ0001')).status===403,'no production reads on '+host);
}
check((await visit(PREVIEW,'/')).ok,'preview assets');
check(waits.length===0,'no scheduled preview work');
const version=await (await visit(LIVE_ORIGIN,'/api/make?runner=version')).json();
check(version.runnerProtocol===1 && version.backupProtocol===2,'runner protocol');
check((await visit(LIVE_ORIGIN,'/api/admin')).status===401,'admin needs login');
check((await visit(LIVE_ORIGIN,'/api/orders?id=invalid')).status===400,'live handler reached');
check((await visit(LIVE_ORIGIN,'/api/toString')).status===404,'route allow list');
await Promise.all(waits);
for (const path of ['/api/orders','/api/make','/api/telegram','/api/admin','/api/members']) {
  check((await old(path,'POST')).status===403,'archive denies '+path);
}
check((await old('/api/orders?id=LZ0001','PUT')).status===403,'archive cannot edit');
check((await old('/api/admin')).status===403,'archive cannot use live admin');
check((await old('/api/orders?id=bad')).status===400,'archive code required');

const card = {id:'LZ0001',status:'ready',price:49,hasAudio:true,edit:'private',wa:'private',occ:'Farewell',title:'Song',name:'Name',lyrics:'Lyrics'};
await orders().setJSON(card.id,card);
const song = new Uint8Array(CHUNK+8);
song.set([73,68,51]);
await songs().set(card.id,song);
await shots().set(card.id,'data:image/png;base64,QUJD');
const publicCard = await (await old('/api/orders?id=LZ0001')).json();
check(publicCard.audio==='/api/audio?id=LZ0001' && !publicCard.edit && !publicCard.wa,'public fields only');
check((await old('/api/audio?id=LZ0001','HEAD')).status===200,'audio metadata');
const range = await old('/api/audio?id=LZ0001','GET',{range:'bytes=0-2'});
check(range.status===206 && (await range.arrayBuffer()).byteLength===3,'audio seek');
check((await visit(LIVE_ORIGIN,'/api/audio?id=LZ0001','HEAD')).status===200,'same live audio handler');
await orders().setJSON('LZ0002',{id:'LZ0002',status:'making',engine:'local',approvedAt:1,price:39,memberId:'lost'});
check((await (await old('/api/orders?id=LZ0002')).json()).status==='making' && (await read('LZ0002')).status==='making','archive cannot advance a job');

for (const login of ['visi','sus','phuntsho','sample']) {
  check((await request(login,{action:'history-check'})).status===403,'owner inventory access '+login);
}
check((await request('owner',{action:'history-check'},{'x-tg-by':'operator'})).status===403,'no bot inventory');
check((await api('history-check','invalid')).status===400,'validate IDs');
const selected = await audit('lz0001, LZ0001 LZ0002 LZ0003');
check(selected.orders===2 && selected.proofs===1 && selected.ready===1 && selected.recordings===1,'count files');
check(selected.details[0].issues.length===0 && selected.details[1].issues.includes('Member record missing') && selected.details[2].issues.includes('Order missing'),'identify exceptions');
check(!JSON.stringify(selected).includes('private') && !JSON.stringify(selected).includes('QUJD'),'no private data');
const before = db.prepare('SELECT total_changes() AS n').get().n;
check((await audit()).orders===2 && before===db.prepare('SELECT total_changes() AS n').get().n,'read-only scan');
db.exec("DELETE FROM kv WHERE s='lozey-songs#parts' AND k='LZ0001#0'");
check((await audit('LZ0001')).recordings===0,'incomplete recording');
await shots().set('LZ0003','data:image/png;base64,QUJD');
check((await audit('LZ0003')).details[0].issues.includes('Files without an order'),'orphan proof');
check(!await insertRecording({...card,id:'LZ0003'},song) && !await read('LZ0003'),'preserve orphan proof');
check(!await insertRecording(card,song) && (await read('LZ0001')).edit==='private','preserve concurrent order');
check((await audit('LZ0001')).recordings===0,'do not overwrite existing files');

let calls=0;
globalThis.fetch=async (url,opts)=>{
  calls++;
  if (!url.startsWith(PAGES+'/api/') || opts.redirect!=='error' || opts.headers) throw Error('invalid recovery request');
  const id=url.split('id=')[1];
  if(url.includes('/orders?')) return Response.json({...card,id,audio:'https://example.invalid/foreign',approvedBy:'invalid'});
  if(id==='LZ0004') return new Response(null,{status:404});
  const bytes = id==='LZ0005' ? new Uint8Array(4000) : song;
  return new Response(bytes.buffer,{headers:{'content-type':'audio/mpeg'}});
};
const result=await (await api('import-old','LZ0001 LZ0004 LZ0005 LZ0006')).json();
check(result.done.join()==='LZ0006' && result.skipped.join()==='LZ0001' && result.missing.length===2,'only complete recovery');
check(!await read('LZ0004') && !await read('LZ0005'),'no false ready state');
const restored=await read('LZ0006');
check(restored.imported && !restored.edit && !restored.wa && !restored.approvedBy && restored.hasAudio,'exclude credentials and approvals');
check((await audit('LZ0006')).recordings===1 && (await audit('LZ0006')).flagged===1,'import still requires comparison');
check((await api('import-old','LZ0006')).ok && calls===6,'duplicate import does not fetch');
db.exec("CREATE TRIGGER fail_chunk BEFORE INSERT ON kv WHEN NEW.k='LZ0007#1' BEGIN SELECT RAISE(ABORT, 'simulated full storage'); END");
let aborted=false;
try {await insertRecording({...card,id:'LZ0007'},song);}catch {aborted=true;}
check(aborted && !await read('LZ0007') && !db.prepare("SELECT k FROM kv WHERE k LIKE 'LZ0007%'").get(),'batch rollback');

globalThis.__LOZEY_ENV.TELEGRAM_BOT_TOKEN='fixture';
let hooks=[];
globalThis.fetch=async (url,opts)=>{hooks.push({url,body:JSON.parse(opts.body)});return Response.json({ok:true});};
check(await ensureTgWebhook(PREVIEW,true)==='off' && (await connectTelegram(PAGES)).error && !hooks.length,'legacy cannot set or delete webhook');
check(await ensureTgWebhook(LIVE_ORIGIN)==='set' && hooks[0].body.url===LIVE_ORIGIN+'/api/telegram','live callback');
check(await ensureTgWebhook(LIVE_ORIGIN)==='ok' && hooks.length===1,'deduplicate callback registration');

const ui=readFileSync('public/index.html','utf8').split('<script>')[1].split('</script>')[0];
new Function(ui);
const policy = new Function('location',ui.slice(ui.indexOf('const LIVE_ORIGIN'),ui.indexOf('const STYLES'))+';return {LIVE,ARCHIVE,API,songLink,destination}');
for(const origin of [PAGES,PREVIEW,LIVE_ORIGIN,'https://lozey.netlify.app','https://lozey.example.invalid']) {
  const result=policy({origin,hostname:new URL(origin).hostname,href:origin+'/?test=private#peek-LZ0001'});
  check(result.LIVE===(origin===LIVE_ORIGIN),'checkout origin');
  check(result.songLink(card.id)===(result.ARCHIVE?origin:LIVE_ORIGIN)+'/#song-LZ0001','clean share');
  check(result.destination('peek-LZ0001')===LIVE_ORIGIN+'/#peek-LZ0001' && result.destination('admin?key=123')===LIVE_ORIGIN+'/#make','safe fragments');
}
db.close();
console.log(checks+' consolidation checks passed');
