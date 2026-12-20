// Cloudflare Worker for Lozey: the site files come from public/ (static assets), and /api/... goes to
// the same router the Pages version used. Monday 9 AM Thimphu: the feedback list for the Telegram group.
import { onRequest, mondayDigestNow } from '../functions/api/[[path]].js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(5).split('/').filter(Boolean);
      return onRequest({ request, env, params: { path }, waitUntil: p => ctx.waitUntil(p) });
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(mondayDigestNow(env));
  },
};
