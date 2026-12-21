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

// Use the real admin handler with in-memory storage. Never call a remote engine.
const adminSource=a.replace(/^import .+;$/gm,'').replace('export default async','const handle = async').replace('export const config','const config');
const simulateAdmin = new Function('localMode','role','enqueue','order','startSong',`
  const json=(body,status=200)=>({body,status}), adminOk=()=>'ok', adminWho=()=>role, roleOf=x=>x;
  const can=(_,area)=>area==='orders'||role==='owner', orders=()=>({get:async()=>order});
  const ID_RE=/^LZ[A-Z0-9]{4}$/, defaultEngine=()=>'acestep';
  `+adminSource+';return handle;');
for (const device of ['mac','pc']) {
  const failed={id:'LZT123',test:true,testDevice:device,status:'failed',engine:'local'};
  const request = body=>({method:'POST',json:async()=>body,headers:{get:()=>null}});
  const runAdmin=(local,role,body)=>simulateAdmin(()=>local,role,o=>({body:o,status:200}),failed,()=>{throw Error('paid test')})(request(body));
  const retry={action:'retry',id:failed.id};
  ok((await runAdmin(false,'owner',retry)).status===409,'never retry device tests on a paid service');
  ok((await runAdmin(true,'finance',retry)).status===403,'device retry needs test access');
  ok((await runAdmin(true,'owner',retry)).body.testDevice===device,'retry stays pinned');
  ok((await runAdmin(false,'owner',{action:'test',device})).status===409,'initial test needs local mode');
  const order=(await runAdmin(true,'owner',{action:'test',device})).body;
  ok(order.test===true && order.testDevice===device,'new test targets requested device');
  order.id='TEST';
  await mod.enqueue(order,'owner',async()=>{});
  await mod.runner(mod.req(device),'claim');
  await mod.runner(mod.req(device),'fail');
  ok(mod.get().status==='failed','device failure must stop the test');
}
const renderOptions = new Function('engines','credits','ENG_NAME','ENG_WHERE',
  'return '+ui.split("$('credEng').innerHTML = ")[1].split(';')[0]);
ok(renderOptions([{id:'local'}],[],{acestep:'ACE-Step'},{acestep:'DeepInfra'}).includes('value="acestep"'),'first credit entry');
const directSource = s.slice(s.indexOf('export const singable'),s.indexOf('// Mark an order ready')).replace(/export /g,'');
const direct = new Function('fetch','env','prompt','b64',directSource+';return makeWithAceStep;');
const directOrders=[];
for(const [lines,nu] of [[6,4.17],[9,5.55],[25,11.11],[0,null]]){
  let count=0;
  const stub=async()=>!lines && !count++ ? {status:422} : {status:200,ok:true,json:async()=>({audio:'fixture'})};
  const o={lyrics:Array(lines).fill('Verse').join('\n'),engine:'acestep',hasAudio:true,readyAt:2,created:1};
  await direct(stub,()=>'',()=>'',x=>x)(o);
  ok(o.costNu===nu,'direct cost '+lines);
  ok(o.directCost.status===(nu===null?'unconfirmed':'estimated'),'duration status');
  directOrders.push(o);
}
const [combined]=await credits([...list,...directOrders]);
ok(combined.pending===2 && combined.left===9.55,'combined balance');
const directRows=exportRows(directOrders).map(r=>r.split(',').map(x=>x.slice(1,-1)));
ok(directRows[2][7]==='11.11' && directRows[2][19]==='120','direct CSV');
ok(directRows[3][7]==='' && directRows[3][15]==='unconfirmed','direct CSV unknown');

// Check playback transport independently of the local generator.
const audioSource=readFileSync('server/functions/audio.mjs','utf8')
  .replace(/^import .+;$/gm,'').replace('export default async','const handler=async').replace('export const config','const config');
const audioFor = new Function('orders','songs','ID_RE','URL','Response',audioSource+';return handler;');
class FixtureURL {
  constructor(url){this.searchParams={get:name=>name==='id'?url.split('id=')[1]:null};}
}
class FixtureResponse {
  constructor(data,{status,headers}){Object.assign(this,{data,status,headers});}
}
const clip=Uint8Array.from({length:18000},(_,i)=>i%256);
const playback = async(method,range,status='ready')=>audioFor(
  ()=>({get:async()=>({status})}),()=>({get:async()=>clip.buffer}),/^LZT123$/,FixtureURL,FixtureResponse
)({method,url:'https://mock.invalid/api/audio?id=LZT123',headers:{get:name=>name==='range'?range:null}});
const full=await playback('GET');
ok(full.status===200 && full.headers['content-type']==='audio/mpeg' && full.data.byteLength===18000,'full response');
const head=await playback('HEAD');
ok(head.status===200 && head.data===null && head.headers['content-length']==='18000','audio metadata');
const seek=await playback('GET','bytes=100-199');
ok(seek.status===206 && seek.headers['content-range']==='bytes 100-199/18000' && new Uint8Array(seek.data)[0]===100,'seek');
ok((await playback('GET','bytes=-128')).data.byteLength===128,'suffix range');
ok((await playback('GET','bytes=18000-')).status===416,'invalid seek');
ok((await playback('GET',null,'making')).status===404,'unfinished audio unavailable');
return {tests,balance}};
console.log(await run());
