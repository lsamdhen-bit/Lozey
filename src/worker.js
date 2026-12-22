// Only the production Worker and local Wrangler reach these handlers.
import admin from '../server/functions/admin.mjs';
import audio from '../server/functions/audio.mjs';
import lyrics from '../server/functions/lyrics.mjs';
import make from '../server/functions/make.mjs';
import members from '../server/functions/members.mjs';
import orders from '../server/functions/orders.mjs';
import telegram from '../server/functions/telegram.mjs';
import wall from '../server/functions/wall.mjs';
import roadmap from '../server/functions/roadmap.mjs';
import digest from '../server/functions/feedback-digest.mjs';
import { tick } from '../server/functions/local.mjs';
import { settings } from '../server/lib/shared.mjs';

const routes = { admin, audio, lyrics, make, members, orders, telegram, wall, roadmap };

async function mondayDigest() {
  const now = new Date();
  if (now.getUTCDay() !== 1 || now.getUTCHours() < 3) return;
  const day = now.toISOString().slice(0, 10);
  const last = await settings().get('digest-day').catch(() => null);
  if (last === day) return;
  await settings().set('digest-day', day);
  await digest();
}

function setup(cfEnv, waitUntil) {
  const env = {};
  for (const [k, v] of Object.entries(cfEnv || {})) if (typeof v === 'string') env[k] = v;
  globalThis.__LOZEY_ENV = env;
  globalThis.__LOZEY_DB = cfEnv?.DB;
  globalThis.__waitUntil = waitUntil;
}

export function schedule(event, env, ctx) {
  if (event.cron === '0 3 * * 1') {
    setup(env, null);
    ctx.waitUntil(mondayDigest().catch(e => console.log('digest', String(e).slice(0, 120))));
  } else if (event.cron === '* * * * *' && env.LOZEY_LOCAL === '1' &&
             env.LOZEY_PAID === '1' && env.DEEPINFRA_API_KEY) {
    setup(env, p => ctx.waitUntil(p));
    ctx.waitUntil(tick());
  }
}

export async function dispatch(name, request, env, ctx) {
  setup(env, p => ctx.waitUntil(p));
  const h = Object.hasOwn(routes, name) && routes[name];
  if (!h) return Response.json({error:'not found'}, {status:404});
  try {
    const res = await h(request);
    // Preserve the daily deduplication fallback if the Monday schedule was missed.
    ctx.waitUntil(mondayDigest().catch(e => console.log('digest', String(e).slice(0, 120))));
    return res || new Response(null, { status: 202 });
  } catch (e) {
    console.log(name, String(e?.stack || e).slice(0, 400));
    return Response.json({ error: String(e?.message || e).slice(0, 200) }, { status: 500 });
  }
}
