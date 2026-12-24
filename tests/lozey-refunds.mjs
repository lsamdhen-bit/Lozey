// Run from the repository root with Node 22.13+ or Node 24.
// In-memory SQLite only. No Cloudflare account, payment or song provider needed.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import admin from '../server/functions/admin.mjs';
import memberApi from '../server/functions/members.mjs';
import { orders, publicView, checkSong, refundUntil } from '../server/lib/shared.mjs';
import { members } from '../server/lib/club.mjs';
import { targetDay, resolveFailure, financeReferences } from '../server/lib/refunds.mjs';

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
const now=Date.now(), today=new Date(now+21600000).toISOString().slice(0,10);
const phone='97500000000';
const seed=async(id,overrides={})=>{
  const order={id,price:49,status:'failed',approvedBy:'Checker (Telegram)',paidAt:now-90000000,created:now-90000000,...overrides};
  await orders().setJSON(id,order);return order;
};
const open=(id,amount=49)=>({action:'refund-open',id,amount,depositChecked:true});
const close=(id,amount=49,reference='MOCK-0001')=>({action:'refund-complete',id,amount,reference,sentOn:today,bankConfirmed:true});
const status=async(user,b,n,label)=>check((await request(user,b)).status===n,label);
check(targetDay(Date.parse('2026-12-18T09:00:00Z'))==='2026-12-23','Friday decision targets Wednesday');
check(targetDay(Date.parse('2026-12-20T20:00:00Z'))==='2026-12-24','Bhutan date boundary');
const guest='LZG001';
await seed(guest);
for (const u of ['owner','sample','visi','deku']) await status(u,open(guest),403,'restricted '+u);
check((await request('sus',open(guest),{'x-tg-by':'Other'})).status===403,'no Telegram refund');
await status('sus',{...open(guest),depositChecked:false},400,'requires verified deposit');
await status('sus',open(guest,39),409,'cannot set arbitrary amount');
await status('sus',close(guest),409,'must first be pending');
for (const bad of [{status:'making'},{status:'ready'},{status:'checking'},{status:'rejected'},{hasAudio:true},{test:true},{imported:'old site'},{approvedBy:null},{mocked:true},{refunded:true},{price:0},{price:-1},{price:null}]) {
  const o=await seed('LZBAD1',bad);
  await status('sus',open(o.id,o.price),409,'skip '+JSON.stringify(bad));
}
const claims=await Promise.all(['sus','phuntsho'].map(u=>request(u,open(guest))));
check(claims.map(x=>x.status).sort().join()==='200,409','one claimant');
const pending=await read(guest), handler=pending.refund.openedBy.toLowerCase();
check(publicView(pending).refundState==='pending' && !publicView(pending).refund,'safe pending state');
await status(handler==='sus'?'phuntsho':'sus',close(guest),403,'second handler blocked');
for(const action of ['retry','backup','approve','reject']) await status('owner',{action,id:guest,buyerAgreed:true},409,'pending blocks '+action);
for(const bad of [{reference:''},{reference:guest},{reference:'=bad'},{sentOn:'2026-02-30'},{sentOn:'2099-12-01'},{bankConfirmed:false}])
  await status(handler,{...close(guest),...bad},400,'invalid transfer '+JSON.stringify(bad));
await status(handler,close(guest),200,'guest refund');
await status(handler,close(guest),409,'no repeat completion');
await status('sus',{action:'retry',id:guest,buyerAgreed:true},409,'no generation after refund');
const finished=await read(guest);
check(finished.status==='failed' && finished.refund.state==='refunded' && finished.approvedBy===pending.approvedBy,'audit and song status preserved');
check(!JSON.stringify(finished).includes('MOCK-0001') && !JSON.stringify(publicView(finished)).includes(handler),'private reference and checker');
check((await financeReferences())[guest]==='MOCK-0001','reference stored once');
for(const user of ['sus','visi','owner','sample']){
  const data=await (await request(user)).json();
  check(data.canRefund===(user==='sus') && JSON.stringify(data).includes('MOCK-0001')===(user==='sus'),'restricted ledger '+user);
}

await members().setJSON(phone,{phone,credit:2,free:0,songs:1,paid:1,tokens:[phone+'.test']});
const mixed='LZM001';
await seed(mixed,{memberId:phone,price:29,creditUsed:10,counted:true});
const member=()=>members().get(phone,{type:'json'});
await status('sus',open(mixed,29),200,'mixed order opened');
await status('sus',close(mixed,29,'mock 0001'),409,'reused transfer reference');
check((await member()).credit===2 && (await read(mixed)).refund.state==='pending','reused reference has no side effects');
const stale=await read(mixed),transfer=close(mixed,29,'MOCK-0002');
const pair=await Promise.all([resolveFailure(stale,transfer,'Sus',now+5000),resolveFailure(stale,transfer,'Sus',now+5000)]);
check(pair.map(x=>x.status).sort().join()==='200,409','single completion under concurrent submits');
const m=await member();
check(m.credit===12 && m.paid===0 && m.songs===0,'credit restored once and counts adjusted');
const history=await (await memberApi(new Request('https://example.invalid/api/members',{headers:{'x-member':phone+'.test'}}))).json();
check(history.songs.some(s=>s.id===mixed && s.refundState==='refunded') && !JSON.stringify(history).includes('MOCK-'),'member history');
const reward='LZF001';
await seed(reward,{price:0,freeUsed:true,memberId:phone});
await status('sus',open(reward,0),409,'no cash for a reward');
const restore={action:'restore-benefit',id:reward,amount:0,restoreConfirmed:true};
await status('sus',restore,200,'return free song');
await status('sus',restore,409,'no double benefit');
check((await member()).free===1 && (await read(reward)).refund.state==='restored','benefit only');
const remake='LZR001';
await seed(remake,{memberId:phone,price:39});
await status('sus',{action:'retry',id:remake},400,'remake must be agreed');
await status('sus',{action:'retry',id:remake,buyerAgreed:true},200,'agreed remake');
const retry=await read(remake);
check(retry.status==='making' && retry.remakes.length===1 && retry.approvedBy==='Checker (Telegram)' && (await member()).credit===12,'original approval, no further debit');
await status('sus',open(remake,39),409,'active remake excluded');
const timed=await seed('LZTIM1',{status:'making',engine:'local',approvedAt:now-610000});
check((await checkSong(timed)).status==='failed','timeout');
await status('sus',open(timed.id),200,'timeout can be settled');
const html=readFileSync('public/index.html','utf8'),ui=html.split('<script>')[1].split('</script>')[0];
new Function(ui);
const helpers=ui.slice(ui.indexOf('function paymentState'),ui.indexOf("$('adList').addEventListener('submit'"));
const {refundSummary,needsHelp,reviewDue,resolutionCard}=new Function('adData','esc',helpers+';return {refundSummary,needsHelp,reviewDue,resolutionCard}')({me:pending.refund.openedBy,canRefund:true},String);
const totals=refundSummary([finished,await read(mixed),await read(reward),await read(timed.id),retry]);
check(totals.refunded===78 && totals.pending===49 && totals.gross===166 && totals.net===88,'net excludes only completed bank refunds');
check(!needsHelp(finished) && !needsHelp(pending) && reviewDue(retry),'queue and original 24h clock');
check(resolutionCard(pending).includes('refund-complete') && !resolutionCard(finished).includes('<form'),'pending and completed controls');
const segment=(a,b)=>ui.slice(ui.indexOf(a),ui.indexOf(b,ui.indexOf(a)+1));
const examples=[{...finished,transferReference:'MOCK-0001'},await read(mixed),await read(reward),await read(timed.id),retry];
const csvCode=segment('function generationLabel','const ENG_NAME =')+helpers+
  segment("const cols = ['order'","const blob = new Blob([[cols.join");
const csv=new Function('srv','const ENG_NAME={};'+csvCode+';return {cols,rows}')(examples);
const [header,rows]=[csv.cols,csv.rows.map(line=>line.split(',').map(v=>v.slice(1,-1)))];
const value=(row,key)=>rows[row][header.indexOf(key)];
check(rows.every(row=>row.length===header.length),'aligned finance CSV');
check(value(0,'paid_nu')==='49' && value(0,'refunded_nu')==='49' && value(0,'net_nu')==='0' && value(0,'transfer_reference')==='MOCK-0001','refund CSV');
check(value(1,'refunded_nu')==='29' && value(1,'credit_returned_nu')==='10' && value(2,'free_song_returned')==='yes','mixed and reward CSV');
check(value(3,'net_nu')==='49' && value(3,'pending_nu')==='49' && value(4,'remakes_agreed')==='1','pending and remake CSV');

const elements={orderSearch:{value:''},orderStatus:{value:'pending'},adList:{},stats:{},historyCount:{},refundQueue:{},savedNote:{},myList:{}};
const paint=new Function('srv','$','adData','visibleOrders',
  "const API=true,adRole='finance',adPass=null,areas=['orders'],falReady=true,esc=String,ago=()=>'',SPICE=()=>'';"+
  segment('const BUYER_MSG =','function visibleOrders')+segment('function myList()','let srv =')+
  helpers+segment('function historyMatches',"$('orderSearch').oninput")+
  segment('const whoOf =','document.addEventListener')+
  segment('function adList()',"$('adList').addEventListener('click'")+
  'adList();myList();');
const render=(status,who='Sus')=>{
  elements.orderStatus.value=status;
  paint(examples,id=>elements[id],{me:who,canRefund:true},()=>[publicView(finished),publicView(pending)]);
  return elements.adList.innerHTML;
};
const assigned=render('pending');
check(assigned.includes('refund-complete') && !assigned.includes('data-retry') && !assigned.includes(guest),'pending claim UI');
check(!render('pending','Phuntsho').includes('refund-complete'),'second handler has no form');
check(render('refunded').includes('MOCK-0001') && !render('refunded').includes('data-retry'),'no refunded retry control');
check(render('review').includes(remake) && !render('review').includes(guest),'24 hour filter');
check(elements.myList.innerHTML.includes('Refunded') && elements.myList.innerHTML.includes('Refund pending') && !elements.myList.innerHTML.includes('MOCK-'),'buyer status without reference');

// Refund window: 7 days from payment, and only for orders paid since it was announced.
const w0=Date.parse('2026-12-24T12:00:00Z'), day=864e5;
const fresh=await seed('LZW001',{paidAt:w0+1000,created:w0+1000}), older=await seed('LZW002',{paidAt:w0-1000,created:w0-1000});
check(refundUntil(fresh)===w0+1000+7*day && refundUntil(older)===null,'window counts from payment');
const ask=(o,at,extra={})=>resolveFailure(o,{...open(o.id),...extra},'Sus',at);
check((await ask(fresh,w0+7*day+5000)).status===400,'late refund needs an in-time request');
check((await ask(fresh,w0+7*day+5000,{askedInTime:true})).status===200 && (await read('LZW001')).refund.askedInTime===true,'in-time request settled later');
check((await ask(older,w0+30*day)).status===200,'earlier orders keep earlier terms');
const intime=await seed('LZW003',{paidAt:w0+1000,created:w0+1000});
check((await ask(intime,w0+6*day)).status===200 && !('askedInTime' in (await read('LZW003')).refund),'inside the window');

// Buyer messages: exact words, one entry per kind, order access only, never automatic.
const buyer=await seed('LZW004',{status:'ready',hasAudio:true,wa:'97500000001'});
await status('sus',{action:'msg-opened',id:buyer.id,kind:'ready'},200,'record opened message');
await status('sus',{action:'msg-opened',id:buyer.id,kind:'other'},400,'known messages only');
await status('visi',{action:'msg-opened',id:buyer.id,kind:'ready'},403,'order access needed');
const told=(await (await request('sus')).json()).orders.find(o=>o.id===buyer.id);
check(told.msgs.ready.by==='Sus' && JSON.stringify(await read(buyer.id))===JSON.stringify(buyer),'log kept apart from the order');
const words=new Function('esc','songLink',segment('const BUYER_MSG =','const PILL =')+segment('const sendText =','function paymentState')+helpers+';return {buyerMsg,BUYER_MSG}')(String,id=>'https://x/#song-'+id);
check(decodeURIComponent(words.buyerMsg({...buyer,status:'ready'},'ready')).includes('?text=Your song is ready,\nhttps://x/#song-LZW004'),'ready words with link');
check(decodeURIComponent(words.buyerMsg({...buyer,status:'checking'},'paid')).includes('?text=Got your payment, your song unlocks within a few hours."'),'payment words');
check(!words.buyerMsg({...buyer,price:0},'paid') && !words.buyerMsg({...buyer,wa:''},'paid'),'no payment message without a payment or number');

// Strategy sees aggregate totals without ever rendering the private order controls.
const strategy=await (await request('visi')).json();
const privatePending=strategy.orders.find(o=>o.refund?.state==='pending');
check(privatePending && !privatePending.refund.openedBy && !privatePending.refund.target,'strategy has only summary fields');
elements.adList.replaceChildren=()=>{elements.adList.innerHTML='';};
const renderSummary=new Function('srv','$',
  "const API=true,adRole='strategy',areas=['money'],adPass=null;"+
  helpers+segment('function adList()',"$('adList').addEventListener('click'")+'adList();');
renderSummary(strategy.orders,id=>elements[id]);
check(!elements.adList.innerHTML && elements.stats.innerHTML.includes('Pending refunds'),'strategy totals without private cards');
db.close();
console.log(checks+' refund checks passed');
