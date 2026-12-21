import { readFileSync } from 'node:fs';
// Offline regression tests. No real credentials, provider calls or device access.
const run = async ()=>{let [l,s,a,p]=["server/functions/local.mjs","server/lib/shared.mjs","server/functions/admin.mjs","public/index.html"].map(k=>readFileSync(k,'utf8'));let tests=0;function ok(x,label){if(!x)throw Error(label);tests++}
for(let file of [l,s,a])new Function(file.replace(/^import .+;$/gm,'').replace(/export (default )?/g,''))
let ui=p.split('<script>')[1].split('</script>')[0];new Function(ui)
let mock=`
let record, calls=0, fail=false,secs=60;
const env=k=>({LOZEY_MAC_KEY:'m'.repeat(32),LOZEY_PC_KEY:'p'.repeat(32),LOZEY_PAID:'1',LOZEY_LOCAL:'1',DEEPINFRA_API_KEY:'stub'})[k],json=(data,status=200)=>({data,status}),ID_RE=/^TEST$/,orders=()=>({get:async()=>JSON.parse(record)}),STYLE_PROMPT={},singable=x=>x,songSeconds=()=>secs,crypto={randomUUID:()=>'mock'},Buffer={byteLength:x=>x.length,from:x=>x},timingSafeEqual=(a,b)=>a===b,alertTeam=async()=>{},saveSong=async o=>{o.hasAudio=true;o.status='ready'},data=new Uint8Array(18000); data.set([73,68,51]);
const fetch=async(url)=>{if(url==='https://mock.invalid')return {ok:true,arrayBuffer:async()=>data.buffer};calls++;return {ok:!fail,status:401,json:async()=>({audio:'https://mock.invalid'})}};
const globalThis={__LOZEY_DB:{prepare:sql=>({run:async()=>{},bind:(...x)=>({all:async()=>({results:[{v:record}]}),run:async()=>{if(sql.startsWith('UPDATE')){if(record!==x[3])return {meta:{changes:0}};record=x[0]}else if(sql.includes('lozey-orders')) record=x[1];return {meta:{changes:1}}}})})}};
const req=role=>({method:'POST',arrayBuffer:async()=>data.buffer,headers:{get:k=>({authorization:'Bearer '+role[0].repeat(32),'x-order':'TEST','x-lease':'mock','content-length':18000})[k]}});
`;
let mod=new Function(mock+l.replace(/^import .+;$/gm,'').replace(/export /g,'')+`return {runner,backup,enqueue,req,tick,init:(o,n,f)=>{record=JSON.stringify(o);secs=n;fail=f},get:()=>JSON.parse(record),calls:()=>calls}`)();
for(let role of ['mac','pc']){let o={test:true,id:'TEST',status:'checking',testDevice:role};ok((await mod.enqueue(o,'mock',async()=>{})).status===200,'queue');ok(!(await mod.runner(mod.req(role==='mac'?'pc':'mac'),'claim')).data.job,'wrong device');ok((await mod.runner(mod.req(role),'claim')).data.job.id==='TEST','claim');ok((await mod.runner(mod.req(role),'complete')).status===200,'complete');ok(mod.get().generatedBy===role&&mod.get().costNu===0&&mod.get().status==='ready','record');ok((await mod.backup(mod.get())).status===409&&mod.calls()===0,'paid blocked')}
let list=[];for(let [n,c] of [[45,4.17],[60,5.55],[120,11.11],[60,null]]){let o={id:'TEST',status:'failed',engine:'local',approvedAt:1,costNu:0};mod.init(o,n,c===null);await mod.backup(o);let r=mod.get();list.push(r);ok(r.costNu===c,'cost '+n);ok(r.reservedMills===120&&r.backupCost.seconds===n,'hold');ok(r.status===(c===null?'failed':'ready'),'status');ok((await mod.backup(r)).status===409,'duplicate')}
let credits=new Function("const ENGINES={acestep:{usd:0.065}},LOW_SONGS=1, settings=()=>({get:async()=>({acestep:{at:1,usd:10}})});return "+s.slice(s.indexOf('async function creditState'),s.indexOf('export async function setCredit')))();let [balance]=await credits(list);ok(balance.made===3&&balance.left===9.78&&balance.pending===1,'credits '+JSON.stringify(balance));let labels=ui.slice(ui.indexOf('function generationLabel'),ui.indexOf('const ENG_NAME ='));
let exportRows=new Function('srv',labels+'const approvedNu=()=>0,paymentState=()=> "Test",ENG_NAME={};'+ui.slice(ui.indexOf("const cols = ['order'"),ui.indexOf('const blob = new Blob([[cols.join'))+'return rows');
let rows=exportRows([...list,{backupAttempt:2,engine:'local',hasAudio:true,costNu:0},{engine:'local',generatedBy:'pc',hasAudio:true,costNu:0}].map(x=>({...x,created:1}))).map(r=>r.split(',').map(x=>x.slice(1,-1)));
ok(rows[1][7]==='5.55'&&rows[1][16]==='60','csv estimate');
ok(rows[3][7]===''&&rows[3][15]==='unconfirmed','csv failure');
ok(rows[4][7]===''&&rows[4][15]==='unconfirmed','csv legacy');
ok(rows[5][6]==='Desktop'&&rows[5][7]==='0','csv local');
return {tests,balance}};
console.log(await run());
