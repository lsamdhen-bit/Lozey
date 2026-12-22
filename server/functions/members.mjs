// Lozey Club: join, log in, see credit and rewards, claim share and feedback rewards, post to the Wall.
import { orders, json, ID_RE, alertTeam, blocked, settings } from '../lib/shared.mjs';
import { members, promos, pics, NOTE_TAGS, rules, phoneKey, newMember, pinOk, newToken, memberFrom, memberView, quote } from '../lib/club.mjs';
import { randomBytes } from 'node:crypto';

const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const PIN_RE = /^\d{4,6}$/;

// The member may use an order they made while logged in, or one made on this phone (its edit code).
async function ownOrder(m, id, edit) {
  if (!ID_RE.test(id || '')) return null;
  const o = await orders().get(id, { type: 'json' });
  if (!o || o.test) return null;
  if (o.memberId === m.phone) return o;
  if (!o.memberId && typeof edit === 'string' && edit.length >= 20 && edit === o.edit) { const before=JSON.stringify(o); o.memberId=m.phone; return await orders().compareJSON(o.id,before,o)?o:null; }
  return null;
}

export default async (req) => {
  const r = await rules();
  if (req.method === 'GET') {
    const m = await memberFrom(req);
    const mine = [], songs = [];
    if (m) {
      for (const [,p] of await promos().entriesJSON()) { if (p?.phone === m.phone) mine.push({ kind: p.kind, orderId: p.orderId, tag: p.tag, text: p.kind === 'note' ? p.text : undefined, status: p.status, at: p.at }); }
      // Songs this member ordered while logged in, so they show on any phone.
      for (const [,o] of await orders().entriesJSON()) { if (o?.memberId === m.phone && !o.test) songs.push({ id: o.id, title: o.title, name: o.name, status: o.status, refundState:o.refund?.state || null, price:o.price, at: o.paidAt || o.created }); }
      songs.sort((a, b) => b.at - a.at);
    }
    const slang = await settings().get('slang', { type: 'json' }).catch(() => null);
    return json({ rules: r, member: m ? memberView(m, r) : null, quote: quote(m, r), claims: mine, songs, slang: slang?.text || null });
  }
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }

  if (b.action === 'join' || b.action === 'login') {
    const phone = phoneKey(b.phone), pin = String(b.pin || '');
    if (!phone) return json({ error: 'Type your phone number, like 17 12 34 56.' }, 400);
    if (!PIN_RE.test(pin)) return json({ error: 'Your PIN is 4 to 6 numbers.' }, 400);
    let m = await members().get(phone, { type: 'json' });
    const prior=m?JSON.stringify(m):null;
    if (b.action === 'join') {
      const name = str(b.name, 30);
      if (!name) return json({ error: 'Type your name.' }, 400);
      if (blocked(name)) return json({ error: 'Pick another name.' }, 422);
      if (m) return json({ error: 'That number is already in Lozey Dheytshen. Log in instead.' }, 409);
      m = newMember(name, phone, pin);
    } else {
      if (!m) return json({ error: 'No member with that number. Join first, it is free.' }, 404);
      if (m.lockUntil > Date.now()) return json({ error: 'Too many wrong PINs. Try again in 15 minutes.' }, 429);
      if (!pinOk(m, pin)) {
        m.fails = (m.fails || 0) + 1; if (m.fails >= 5) { m.fails = 0; m.lockUntil = Date.now() + 15 * 60 * 1000; }
        if(!await members().compareJSON(phone,prior,m)) return json({error:'Account changed. Please try again.'},409);
        return json({ error: 'Wrong PIN.' }, 401);
      }
      m.fails = 0;
    }
    const token = newToken(m);
    if(!await members().compareJSON(phone,prior,m)) return json({error:'Account changed. Please try again.'},409);
    if (b.action === 'join') { try { await alertTeam(`New Lozey Dheytshen member: ${m.name}.`); } catch {} }
    return json({ token, member: memberView(m, r), quote: quote(m, r) }, b.action === 'join' ? 201 : 200);
  }

  const m = await memberFrom(req);
  if (!m) return json({ error: 'Log in to Lozey Dheytshen first.' }, 401);

  if (b.action === 'logout') {
    const before=JSON.stringify(m);
    m.tokens = (m.tokens || []).filter(t => t !== req.headers.get('x-member'));
    if(!await members().compareJSON(m.phone,before,m)) return json({error:'Account changed. Please log out again.'},409);
    return json({ ok: true });
  }

  if (b.action === 'note') {
    // A post for the Dheytshen feed: a joke, a slang idea, feedback, a picture or anything. The promos team checks it first.
    const tag = NOTE_TAGS.includes(b.tag) ? b.tag : 'other', text = str(b.text, 280);
    const pic = typeof b.pic === 'string' ? b.pic : '';
    if (pic && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(pic) || pic.length > 700000)) return json({ error: 'That picture is too big or not a picture.' }, 400);
    if (!text && !pic) return json({ error: 'Write something or add a picture.' }, 400);
    if (text && blocked(text)) return json({ error: 'Keep it kind, please.' }, 422);
    const waiting=(await promos().entriesJSON()).filter(([,p])=>p.kind==='note' && p.phone===m.phone && p.status==='pending').length;
    if (waiting >= 10) return json({ error: 'You have 10 posts waiting for the team. Try again once they check them.' }, 429);
    const id = randomBytes(5).toString('hex'), key = `note:${id}`;
    if (pic) await pics().set(id, pic);
    await promos().setJSON(key, { key, id, kind: 'note', tag, text, hasPic: !!pic, phone: m.phone, name: m.name, status: 'pending', at: Date.now(), likes: 0 });
    try { await alertTeam(`${m.name} posted ${tag === 'pic' ? 'a picture' : tag === 'slang' ? 'a slang idea' : 'a ' + tag} for Dheytshen. Check it in Admin > Promos.`); } catch {}
    return json({ ok: true, status: 'pending' }, 201);
  }

  if (b.action === 'share' || b.action === 'feedback' || b.action === 'post') {
    if (b.action === 'share' && !r.share) return json({ error: 'Share rewards are paused. You can still share your song link.' }, 409);
    const o = await ownOrder(m, b.id, b.edit);
    if (!o) return json({ error: 'That song is not yours, or it is from before you joined and not on this phone.' }, 403);
    if (o.status !== 'ready') return json({ error: 'Wait until the song is ready.' }, 409);
    const key = `${b.action}:${o.id}`;
    if (await promos().get(key)) return json({ error: b.action === 'post' ? 'This song is already on the Wall list.' : 'You already sent this for that song.' }, 409);
    const p = { key, kind: b.action, orderId: o.id, phone: m.phone, name: m.name, status: 'pending', at: Date.now() };
    if (b.action === 'share') {
      const shot = typeof b.shot === 'string' ? b.shot : '';
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(shot) || shot.length > 700000) return json({ error: 'Add a screenshot of your share.' }, 400);
      p.shot = shot; p.where = str(b.where, 40);
    } else if (b.action === 'feedback') {
      p.text = str(b.text, 600); p.stars = Math.min(5, Math.max(1, Math.round(Number(b.stars) || 0)));
      if (p.text.length < 10) return json({ error: 'Write a little more, at least a sentence.' }, 400);
      if (blocked(p.text)) return json({ error: 'Keep it kind, please.' }, 422);
    } else {
      p.caption = str(b.caption, 140);
      if (blocked(p.caption)) return json({ error: 'Keep the caption kind, please.' }, 422);
      p.likes = 0; p.id = randomBytes(5).toString('hex');
    }
    if(!await promos().compareJSON(key,null,p)) return json({error:'Already submitted.'},409);
    const what = { share: `a share screenshot (Nu ${r.share} credit)`, feedback: `feedback, ${p.stars} stars`, post: 'a song for the Wall' }[b.action];
    try { await alertTeam(`${m.name} sent ${what} for ${o.id}. Check it in Admin > Promos.`); } catch {}
    return json({ ok: true, status: 'pending' }, 201);
  }
  return json({ error: 'unknown action' }, 400);
};

export const config = { path: '/api/members' };
