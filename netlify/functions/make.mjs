// Background function: makes a song with Google Lyria or ACE-Step (both can take a while).
// Called by /api/admin with the admin password. Never throws, so Netlify doesn't retry and pay twice.
import { orders, json, ID_RE, adminOk, makeWithLyria, makeWithAceStep, saveSong, alertTeam, warnIfLow } from '../lib/shared.mjs';

export default async (req) => {
  if (adminOk(req) !== 'ok') return json({ error: 'no' }, 401);
  let id;
  try { ({ id } = await req.json()); } catch { return; }
  if (!ID_RE.test(id || '')) return;
  const o = await orders().get(id, { type: 'json' });
  if (!o || o.status !== 'making' || o.startedAt) return;
  o.startedAt = Date.now();
  await orders().setJSON(id, o);
  try {
    const mp3 = o.engine === 'lyria' ? await makeWithLyria(o) : o.engine === 'acestep' ? await makeWithAceStep(o) : null;
    if (!mp3) throw new Error('unknown song maker ' + o.engine);
    await saveSong(o, mp3);
  } catch (e) {
    o.status = 'failed'; o.error = String(e.message || e).slice(0, 200);
  }
  o.tookMs = Date.now() - o.startedAt;
  await orders().setJSON(id, o);
  try {
    await alertTeam(o.status === 'ready'
      ? `Song ready for order ${id} (${o.name}). Send it to the buyer: Lozey > Orders > Send on WhatsApp. ${new URL(req.url).origin}/#admin`
      : `Song failed for order ${id} (${o.name}): ${o.error}. Try again in Admin.`);
  } catch {}
  if (o.status === 'ready') { try { await warnIfLow(o.engine); } catch (e) { console.log('credit check', String(e).slice(0, 120)); } }
};

export const config = { path: '/api/make', background: true };
