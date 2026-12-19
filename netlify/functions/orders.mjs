// Buyers: send a paid order (POST) and check an order by its code (GET ?id=LZxxxx).
import { orders, shots, json, ID_RE, STYLES, OCCS, blocked, publicView, checkSong, alertTeam, PRICE } from '../lib/shared.mjs';

const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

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
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);

  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const id = str(b.id, 6);
  const o = {
    id,
    name: str(b.name, 40), nick: str(b.nick, 40), title: str(b.title, 80), lyrics: str(b.lyrics, 3500),
    occ: OCCS.includes(b.occ) ? b.occ : 'Just because', style: STYLES.includes(b.style) ? b.style : STYLES[0],
    lang: ['en', 'mix', 'dz'].includes(b.lang) ? b.lang : 'mix',
    bday: /^\d{4}-\d{2}-\d{2}$/.test(b.bday || '') ? b.bday : '', age: str(String(b.age ?? ''), 3), lock: !!b.lock,
    status: 'checking', created: Date.now(), paidAt: Date.now(),
  };
  const shot = typeof b.shot === 'string' ? b.shot : '';
  if (!ID_RE.test(id)) return json({ error: 'bad id' }, 400);
  if (!o.name || !o.title || o.lyrics.length < 20) return json({ error: 'missing name, title or lyrics' }, 400);
  if (blocked(`${o.name} ${o.nick} ${o.title} ${o.lyrics}`)) return json({ error: 'too mean' }, 422);
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(shot) || shot.length > 700000) return json({ error: 'screenshot missing or too big' }, 400);
  if (await orders().get(id)) return json({ error: 'code taken' }, 409);

  await shots().set(id, shot);
  await orders().setJSON(id, o);
  const admin = `${url.origin}/#admin`;
  try {
    await alertTeam(`New Lozey order ${id}: roast song for ${o.name}, Nu ${PRICE}.\nCheck the mBoB payment in this screenshot, then approve it in Admin: ${admin}`, shot);
  } catch (e) { console.log('alert error', String(e).slice(0, 120)); }
  return json(publicView(o), 201);
};

export const config = { path: '/api/orders' };
