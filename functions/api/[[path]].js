// Compatibility only. Old #orders and #song links may still need the Pages database.
// Never run the Worker router here. A normal order lookup can advance a paid job.
import audio from '../../server/functions/audio.mjs';
import { ID_RE, orders, publicView, json } from '../../server/lib/shared.mjs';

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const read = url.pathname === '/api/orders' && request.method === 'GET';
  const play = url.pathname === '/api/audio' && ['GET','HEAD'].includes(request.method);
  if (url.origin !== 'https://lozey.pages.dev' || (!read && !play)) {
    return json({error:'This archive only plays existing songs. Use the live site for new orders.'}, 403);
  }
  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id)) return json({error:'bad id'}, 400);
  globalThis.__LOZEY_DB = env.DB;
  if (play) return audio(request);
  const o = await orders().get(id, {type:'json'});
  if (!o || o.id !== id) return json({error:'not found'}, 404);
  return Response.json(publicView(o), {headers:{'cache-control':'private, no-store'}});
}
