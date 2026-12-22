// The only live entry point. Leave the D1 binding and both schedules in wrangler.jsonc.
import { LIVE_ORIGIN } from './server/lib/shared.mjs';
import { dispatch, schedule } from './src/worker.js';

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const dev = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.origin !== LIVE_ORIGIN && !dev) {
      // Previews may share production bindings. Do not redirect credentials, uploads or jobs.
      return Response.json({error:'Open the live Lozey site to use this feature.'}, {status:403});
    }
    return dispatch(url.pathname.slice(5).split('/')[0], request, env, ctx);
  },
  scheduled: schedule,
};
