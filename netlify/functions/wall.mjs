// The Wall: songs members chose to show, after the promos team approved them.
// GET /api/wall lists them. POST {action:'like', id} adds a like.
import { orders, json } from '../lib/shared.mjs';
import { promos } from '../lib/club.mjs';

export default async (req) => {
  if (req.method === 'GET') {
    const { blobs } = await promos().list({ prefix: 'post:' });
    const posts = [];
    for (const b of blobs) {
      const p = await promos().get(b.key, { type: 'json' });
      if (p?.status !== 'ok' || p.kind !== 'post') continue;
      const o = await orders().get(p.orderId, { type: 'json' });
      if (!o || o.status !== 'ready') continue;
      posts.push({ id: p.id, orderId: o.id, title: o.title, nick: o.nick || o.name, occ: o.occ, style: o.style, spice: o.spice || 3, stickers: o.stickers || [],
        audio: o.hasAudio ? `/api/audio?id=${o.id}` : null, caption: p.caption || '', by: (p.name || '').split(' ')[0], likes: p.likes || 0, at: p.okAt || p.at });
    }
    posts.sort((a, b) => b.at - a.at);
    return json({ posts: posts.slice(0, 60) }, 200);
  }
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  if (b.action !== 'like' || !/^[0-9a-f]{10}$/.test(b.id || '')) return json({ error: 'bad request' }, 400);
  const { blobs } = await promos().list({ prefix: 'post:' });
  for (const x of blobs) {
    const p = await promos().get(x.key, { type: 'json' });
    if (p?.id === b.id && p.kind === 'post' && p.status === 'ok') { p.likes = (p.likes || 0) + (b.undo ? -1 : 1); if (p.likes < 0) p.likes = 0; await promos().setJSON(x.key, p); return json({ likes: p.likes }); }
  }
  return json({ error: 'not found' }, 404);
};

export const config = { path: '/api/wall' };
