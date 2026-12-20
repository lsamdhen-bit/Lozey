import original from './src/worker.js';
import { tick } from './server/functions/local.mjs';
export default {
  fetch(request, env, ctx) {
    const url=new URL(request.url);
    if(request.method==='GET' && url.pathname==='/api/make' && url.searchParams.get('runner')==='version')
      return Response.json({runnerProtocol:1,backupProtocol:2});
    return original.fetch(request,env,ctx);
  },
  scheduled(event, env, ctx) {
    if(event.cron!=='* * * * *') return original.scheduled(event,env,ctx);
    if(env.LOZEY_LOCAL!=='1'||env.LOZEY_PAID!=='1'||!env.DEEPINFRA_API_KEY) return;
    globalThis.__LOZEY_DB=env.DB;
    globalThis.__LOZEY_ENV=Object.fromEntries(Object.entries(env).filter(([,v])=>typeof v==='string'));
    globalThis.__waitUntil=p=>ctx.waitUntil(p);
    ctx.waitUntil(tick());
  }
};
