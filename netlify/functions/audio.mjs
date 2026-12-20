// Plays a finished song: GET /api/audio?id=LZxxxx returns the mp3 kept in Blobs.
import { orders, songs, ID_RE } from '../lib/shared.mjs';

export default async (req) => {
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!ID_RE.test(id)) return new Response('bad id', { status: 400 });
  const o = await orders().get(id, { type: 'json' });
  if (!o || o.status !== 'ready') return new Response('not ready', { status: 404 });
  const mp3 = await songs().get(id, { type: 'arrayBuffer' });
  if (!mp3) return new Response('no audio', { status: 404 });
  const h = { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=86400' };
  if (new URL(req.url).searchParams.get('dl')) h['content-disposition'] = `attachment; filename="lozey-${id}.mp3"`;
  return new Response(mp3, { headers: h });
};

export const config = { path: '/api/audio' };
