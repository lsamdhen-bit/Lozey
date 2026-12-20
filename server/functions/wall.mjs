// The Dheytshen feed: songs and posts (jokes, slang ideas, feedback, pictures) that members shared,
// after the promos team said ok. GET /api/wall lists them, GET /api/wall?pic=<id> shows a post's picture,
// POST {action:'like', id} adds a like (undo:true takes it back).
import { randomBytes } from "node:crypto";
import { orders, json, blocked } from '../lib/shared.mjs';
import { promos, pics, memberFrom } from '../lib/club.mjs';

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
    return new Response(Buffer.from(m[2], 'base64'), { headers: { 'content-type': m[1], 'cache-control': 'private, no-store' } });
  }
  if (req.method === 'GET') {
    const items = [];
    const all=(await promos().entriesJSON()).map(([,p])=>p).filter(p=>p.status==='ok');
    const comments=all.filter(p=>p.kind==='note' && p.thread).sort((a,b)=>a.at-b.at);
    const thread=id=>{
      const rows=comments.filter(c=>c.thread===id).map(c=>({id:c.id,by:first(c.name),text:c.text,at:c.at,parent:c.parent||null}));
      return rows.filter(c=>!c.parent).slice(-60).map(c=>({...c,replies:rows.filter(x=>x.parent===c.id).slice(-30)}));
    };
    const posts=all.filter(p=>!p.thread && ['post','note'].includes(p.kind)).sort((a,b)=>(b.okAt||b.at)-(a.okAt||a.at)).slice(0,80);
    const songs=posts.some(p=>p.kind==='post')?new Map(await orders().entriesJSON()):new Map();
    for(const p of posts){
        if (p.kind === 'post') {
          const o = songs.get(p.orderId);
          if (!o || o.status !== 'ready') continue;
          items.push({ type: 'song', id: p.id, comments:thread(p.id), orderId: o.id, title: o.title, nick: o.nick || o.name, occ: o.occ, spice: o.spice || 3, stickers: o.stickers || [],
            audio: o.hasAudio ? `/api/audio?id=${o.id}` : null, caption: p.caption || '', by: first(p.name), likes: p.likes || 0, at: p.okAt || p.at });
        } else if (p.kind === 'note') {
          items.push({ type: 'note', id: p.id, comments:thread(p.id), tag: p.tag, text: p.text || '', pic: p.hasPic ? `/api/wall?pic=${p.id}` : null, by: first(p.name), likes: p.likes || 0, at: p.okAt || p.at });
        }
    }
    items.sort((a, b) => b.at - a.at);
    return json({ posts: items.slice(0, 80) });
  }
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  if(!['comment','like'].includes(b.action)||!/^[0-9a-f]{10}$/.test(b.id||'')) return json({error:'Invalid request'},400);
  const all=await promos().entriesJSON();
  const target=all.find(([,p])=>p.id===b.id && !p.thread && p.status==='ok' && ['post','note'].includes(p.kind));
  if(!target) return json({error:'Post unavailable'},404);
  const [key,p]=target;
  if(b.action==='comment'){
    const m=await memberFrom(req);
    if(!m) return json({error:'Sign in to Dheytshen before commenting.'},401);
    const text=typeof b.text==='string'?b.text.trim():'';
    if(!text || text.length>280 || blocked(text)) return json({error:'Write a kind comment of 1 to 280 characters.'},422);
    const parent=b.parent||null;
    if(parent && !all.some(([,v])=>v.thread===p.id && !v.parent && v.id===parent && v.status==='ok')) return json({error:'That comment is unavailable.'},409);
    const pending=all.filter(([,v])=>v.phone===m.phone && v.kind==='note' && v.status==='pending');
    if(pending.length>=10) return json({error:'Please wait for the team to review your posts.'},429);
    if(pending.some(([,v])=>v.thread===p.id && v.parent===parent && v.text===text)) return json({error:'Already waiting for review.'},409);
    const id=randomBytes(5).toString('hex'), k='note:'+id;
    const row={id,key:k,thread:p.id,parent,kind:'note',tag:parent?'reply':'comment',text,orderId:p.orderId||null,
      context:String(parent?all.find(([,v])=>v.id===parent && v.thread===p.id)[1].text:p.text||p.caption||p.orderId).slice(0,100),
      name:m.name,phone:m.phone,status:'pending',at:Date.now()};
    if(!await promos().compareJSON(k,null,row)) return json({error:'Try again.'},409);
    return json({status:'pending'},201);
  }
  const before=JSON.stringify(p);
  p.likes=Math.max(0,(p.likes||0)+(b.undo?-1:1));
  if(!await promos().compareJSON(key,before,p)) return json({error:'Post changed. Refresh to try again.'},409);
  return json({likes:p.likes});
};

export const config = { path: '/api/wall' };
