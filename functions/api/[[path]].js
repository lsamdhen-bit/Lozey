// Cloudflare (Worker in src/worker.js, or Pages): every /api/... request lands here and goes to the matching handler in server/functions.
// Needs, in the Cloudflare project: a D1 database bound as DB, the nodejs_compat flag, and the secrets
// (ADMIN_PASSWORD and the ADMIN_PASSWORD_<NAME> ones, GEMINI_API_KEY, DEEPINFRA_API_KEY, TELEGRAM_BOT_TOKEN).
import admin from '../../server/functions/admin.mjs';
import audio from '../../server/functions/audio.mjs';
import lyrics from '../../server/functions/lyrics.mjs';
import make from '../../server/functions/make.mjs';
import members from '../../server/functions/members.mjs';
import orders from '../../server/functions/orders.mjs';
import telegram from '../../server/functions/telegram.mjs';
import wall from '../../server/functions/wall.mjs';
import roadmap from '../../server/functions/roadmap.mjs';
import digest from '../../server/functions/feedback-digest.mjs';
import { settings } from '../../server/lib/shared.mjs';

const routes = { admin, audio, lyrics, make, members, orders, telegram, wall, roadmap };

// The Monday feedback list for the Telegram group. Pages has no timer, so the first request after
// 9 AM Thimphu time on a Monday sends it, once.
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
// For the Worker's Monday timer.
export async function mondayDigestNow(cfEnv) {
  setup(cfEnv, null);
  await mondayDigest().catch(e => console.log('digest', String(e).slice(0, 120)));
}

export async function onRequest(ctx) {
  setup(ctx.env, p => ctx.waitUntil(p));
  const name = (ctx.params.path || [])[0];
  const h = routes[name];
  if (!h) return Response.json({ error: 'not found' }, { status: 404 });
  try {
    const res = await h(ctx.request);
    ctx.waitUntil(mondayDigest().catch(e => console.log('digest', String(e).slice(0, 120))));
    return res || new Response(null, { status: 202 });
  } catch (e) {
    console.log(name, String(e?.stack || e).slice(0, 400));
    return Response.json({ error: String(e?.message || e).slice(0, 200) }, { status: 500 });
  }
}
