// Buyers: send a paid order (POST) and check an order by its code (GET ?id=LZxxxx).
import { LIVE_ORIGIN, orders, shots, json, ID_RE, STYLES, OCCS, blocked, publicView, checkSong, alertTeam, ensureTgWebhook, PRICE, STICKERS, pickSound } from '../lib/shared.mjs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { members, rules, quote, memberFrom } from '../lib/club.mjs';

const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

// Optional WhatsApp number so the team can send the song. 8-digit Bhutan numbers get 975 in front.
function waNumber(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 15);
  if (/^[1-9]\d{7}$/.test(d)) return '975' + d;
  return /^\d{10,15}$/.test(d) ? d : '';
}

export default async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    if (!ID_RE.test(id)) return json({ error: 'bad id' }, 400);
    let o = await orders().get(id, { type: 'json' });
    if (!o) return json({ error: 'not found' }, 404);
    // Let a waiting buyer move the song along, at most every 10 seconds.
    if (o.status === 'making' && Date.now() - (o.checkedAt || 0) > 10000) {
      try { o = await checkSong(o); } catch {}
    }
    return json(publicView(o));
  }
  if (req.method === 'PUT') {
    // The buyer saves stickers on the card. Only the phone that ordered has the edit code.
    let b;
    try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
    if (!ID_RE.test(b.id || '')) return json({ error: 'bad id' }, 400);
    const o = await orders().get(b.id, { type: 'json' });
    const got = Buffer.from(String(b.edit || '')), want = Buffer.from(String(o?.edit || ''));
    if (!o || !o.edit || got.length !== want.length || !timingSafeEqual(got, want)) return json({ error: 'not yours' }, 403);
    const list = Array.isArray(b.stickers) ? b.stickers.slice(0, 12) : [];
    const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));
    const before=JSON.stringify(o);
    o.stickers = list.filter(t => STICKERS.includes(t?.k)).map(t => ({ k: t.k, x: num(t.x, 0, 100), y: num(t.y, 0, 100), r: num(t.r, -25, 25) }));
    if(!await orders().compareJSON(o.id,before,o)) return json({error:'Order just changed. Please save again.'},409);
    return json(publicView(o));
  }
  if (req.method !== 'POST') return json({ error: 'GET, POST or PUT only' }, 405);

  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const id = str(b.id, 7);
  const submission = /^[a-f0-9-]{36}$/.test(b.submission||'') ? b.submission : null;
  async function existing(){
    const old=await orders().get(id,{type:'json'});
    if(old && submission && old.submission===submission) return json({...publicView(old),edit:old.edit});
    return json({error:old?'Order code already in use. Do not pay again. Contact the team.':'Account changed. Refresh and check your price.'},409);
  }
  if(!ID_RE.test(id)) return json({error:'bad id'},400);
  if(await orders().get(id)) return existing();
  const o = {
    id, submission,
    name: str(b.name, 40), nick: str(b.nick, 40), title: str(b.title, 80), lyrics: str(b.lyrics, 3500),
    occ: OCCS.includes(b.occ) ? b.occ : 'Just because', style: STYLES.includes(b.style) ? b.style : STYLES[0],
    lang: ['en', 'mix', 'dz'].includes(b.lang) ? b.lang : 'mix',
    bday: /^\d{4}-\d{2}-\d{2}$/.test(b.bday || '') ? b.bday : '', age: str(String(b.age ?? ''), 3), lock: !!b.lock,
    wa: waNumber(b.wa), spice: [1, 2, 3, 4, 5].includes(Number(b.spice)) ? Number(b.spice) : 3,
    status: 'checking', created: Date.now(), paidAt: Date.now(), edit: randomBytes(12).toString('hex'), stickers: [],
  };
  const shot = typeof b.shot === 'string' ? b.shot : '';
  // Price: Nu 49 for guests, less for club members, after their free songs and credit.
  const m = await memberFrom(req), q = quote(m, await rules());
  Object.assign(o, { price: q.price, memberId: m?.phone || null, creditUsed: q.credit, freeUsed: q.free });
  o.sound = pickSound(o.spice, id);
  if (!ID_RE.test(id)) return json({ error: 'bad id' }, 400);
  if (!o.name || !o.title || o.lyrics.length < 20) return json({ error: 'missing name, title or lyrics' }, 400);
  if (blocked(`${o.name} ${o.nick} ${o.title} ${o.lyrics}`)) return json({ error: 'too mean' }, 422);
  if (b.price !== undefined && Number(b.price) !== q.price) return json({ error: 'price changed', quote: q }, 412);
  if ((q.price > 0 || shot) && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(shot) || shot.length > 700000)) return json({ error: 'screenshot missing or too big' }, 400);
  // Only the winning insert may attach proof or debit a reward. Batch rolls back on errors.
  const db=globalThis.__LOZEY_DB, debit=m && (q.credit || q.free);
  const cond=debit ? " WHERE EXISTS (SELECT 1 FROM kv WHERE s='lozey-members' AND k=? AND v=?)" : "";
  const batch=[db.prepare("INSERT OR IGNORE INTO kv(s,k,t,v,at) SELECT 'lozey-orders',?,'j',?,?"+cond)
    .bind(id,JSON.stringify(o),o.created,...(debit?[m.phone,JSON.stringify(m)]:[]))];
  const winner=" WHERE EXISTS (SELECT 1 FROM kv WHERE s='lozey-orders' AND k=? AND json_extract(v,'$.edit')=?)";
  if(shot) batch.push(db.prepare("INSERT OR REPLACE INTO kv(s,k,t,v,at) SELECT 'lozey-shots',?,'j',?,?"+winner).bind(id,shot,o.created,id,o.edit));
  if(debit){
    m.credit-=q.credit; if(q.free) m.free-=1;
    batch.push(db.prepare("UPDATE kv SET v=?,at=? WHERE s='lozey-members' AND k=? AND "+winner.slice(7)).bind(JSON.stringify(m),o.created,m.phone,id,o.edit));
  }
  const [insert]=await db.batch(batch);
  if(!insert.meta.changes) return existing();
  const admin = `${LIVE_ORIGIN}/#admin`;
  try {
    await ensureTgWebhook(url.origin).catch(() => {});
    await alertTeam(`New Lozey order ${id}: roast song for ${o.name}, Nu ${q.price}${q.free ? ' (free song for a member)' : q.member ? ` (member${q.credit ? `, Nu ${q.credit} credit used` : ''})` : ''}.${o.wa ? (q.price > 0 ? ' Buyer left a WhatsApp number: open Orders to tell them you got the payment.' : ' Buyer left a WhatsApp number.') : ''}\n${q.price > 0 ? 'Check the mBoB payment in this screenshot, then approve it' : 'Nothing to pay. Approve it'} in Admin: ${admin}`, shot, id);
  } catch (e) { console.log('alert error', String(e).slice(0, 120)); }
  return json({ ...publicView(o), edit: o.edit }, 201);
};

export const config = { path: '/api/orders' };
