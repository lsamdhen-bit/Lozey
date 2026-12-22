import { can, roleOf } from '../lib/club.mjs';
import { runner } from './local.mjs';
// Makes a song with Google Lyria or ACE-Step (both can take a while). On Cloudflare this runs after the
// approve answer has gone back (waitUntil). If it gets cut off, the start time is old and Admin restarts it.
// Never throws, so nothing pays twice by accident.
import { orders, json, ID_RE, adminOk, adminWho, makeWithLyria, makeWithAceStep, saveSong, alertTeam, warnIfLow } from '../lib/shared.mjs';

export const STALE_MS = 3 * 60 * 1000; // a start older than this counts as cut off

export async function makeSong(id, origin) {
  const o = await orders().get(id, { type: 'json' });
  if (!o || o.engine === "local" || o.status !== 'making') return;
  if (o.startedAt && Date.now() - o.startedAt < STALE_MS) return; // someone is already on it
  const before=JSON.stringify(o);
  o.startedAt = Date.now(); o.tries = (o.tries || 0) + 1;
  if(!await orders().compareJSON(id,before,o)) return;
  const claimed = JSON.stringify(o);
  try {
    const mp3 = o.engine === 'lyria' ? await makeWithLyria(o) : o.engine === 'acestep' ? await makeWithAceStep(o) : null;
    if (!mp3) throw new Error('unknown song maker ' + o.engine);
    await saveSong(o, mp3);
  } catch (e) {
    o.status = 'failed'; o.error = String(e.message || e).slice(0, 200);
  }
  o.tookMs = Date.now() - o.startedAt;
  if (!await orders().compareJSON(id,claimed,o)) return;
  try {
    await alertTeam(o.status === 'ready'
      ? `Song ready for order ${id} (${o.name}). Send it to the buyer: Lozey > Orders > Send on WhatsApp. ${origin || ''}/#admin`
      : `Song failed for order ${id} (${o.name}): ${o.error}. Review the failure in Orders. Do not charge again.`);
  } catch {}
  if (o.status === 'ready') { try { await warnIfLow(o.engine); } catch (e) { console.log('credit check', String(e).slice(0, 120)); } }
}

// POST /api/make {id} with the admin password: run it now and wait for it (Admin can use this to finish a stuck song).
export default async (req) => {
  const action = new URL(req.url).searchParams.get("runner");
  if (action === 'version' && req.method === 'GET') return json({runnerProtocol:1});
  if (action) return runner(req,action);
  if (adminOk(req) !== 'ok') return json({ error: 'no' }, 401);
  if (!can(roleOf(adminWho(req)), 'orders')) return json({error:'Order access required'},403);
  let id;
  try { ({ id } = await req.json()); } catch { return json({ error: 'bad json' }, 400); }
  if (!ID_RE.test(id || '')) return json({ error: 'bad id' }, 400);
  await makeSong(id, new URL(req.url).origin);
  return json((await orders().get(id, { type: 'json' })) || {});
};
