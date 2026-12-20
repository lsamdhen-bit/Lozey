// The Dheytshen feed: songs and posts (jokes, slang ideas, feedback, pictures) that members shared,
// after the promos team said ok. GET /api/wall lists them, GET /api/wall?pic=<id> shows a post's picture,
// POST {action:'like', id} adds a like (undo:true takes it back).
import { orders, json } from '../lib/shared.mjs';
import { promos, pics } from '../lib/club.mjs';

const first = n => (n || '').split(' ')[0];

export default async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET' && url.searchParams.has('pic')) {
    const id = url.searchParams.get('pic') || '';
    if (!/^[0-9a-f]{10}$/.test(id)) return new Response('bad id', { status: 400 });
    const p = await promos().get(`note:${id}`, { type: 'json' });
    if (!p || p.status !== 'ok' || !p.hasPic) return new Response('not found', { status: 404 });
    const d = await pics().get(id);
    const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(d || '');
    if (!m) return new Response('not found', { status: 404 });
    return new Response(Buffer.from(m[2], 'base64'), { headers: { 'content-type': m[1], 'cache-control': 'public, max-age=86400' } });
  }
  if (req.method === 'GET') {
    const items = [];
    for (const prefix of ['post:', 'note:']) {
      const { blobs } = await promos().list({ prefix });
      for (const b of blobs) {
        const p = await promos().get(b.key, { type: 'json' });
        if (p?.status !== 'ok') continue;
        if (p.kind === 'post') {
          const o = await orders().get(p.orderId, { type: 'json' });
          if (!o || o.status !== 'ready') continue;
          items.push({ type: 'song', id: p.id, orderId: o.id, title: o.title, nick: o.nick || o.name, occ: o.occ, spice: o.spice || 3, stickers: o.stickers || [],
            audio: o.hasAudio ? `/api/audio?id=${o.id}` : null, caption: p.caption || '', by: first(p.name), likes: p.likes || 0, at: p.okAt || p.at });
        } else if (p.kind === 'note') {
          items.push({ type: 'note', id: p.id, tag: p.tag, text: p.text || '', pic: p.hasPic ? `/api/wall?pic=${p.id}` : null, by: first(p.name), likes: p.likes || 0, at: p.okAt || p.at });
        }
      }
    }
    items.sort((a, b) => b.at - a.at);
    return json({ posts: items.slice(0, 80) });
  }
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  if (b.action !== 'like' || !/^[0-9a-f]{10}$/.test(b.id || '')) return json({ error: 'bad request' }, 400);
  const tryKey = async k => {
    const p = await promos().get(k, { type: 'json' });
    if (p?.id === b.id && p.status === 'ok' && (p.kind === 'post' || p.kind === 'note')) {
      p.likes = Math.max(0, (p.likes || 0) + (b.undo ? -1 : 1)); await promos().setJSON(k, p); return p.likes;
    }
    return null;
  };
  let n = await tryKey(`note:${b.id}`);
  if (n === null) for (const x of (await promos().list({ prefix: 'post:' })).blobs) { n = await tryKey(x.key); if (n !== null) break; }
  return n === null ? json({ error: 'not found' }, 404) : json({ likes: n });
};

export const config = { path: '/api/wall' };
