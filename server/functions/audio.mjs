// Plays a finished song: GET /api/audio?id=LZxxxx returns the mp3 kept in Blobs.
import { orders, songs, ID_RE } from '../lib/shared.mjs';

export default async (req) => {
  if(!['GET','HEAD'].includes(req.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!ID_RE.test(id)) return new Response('bad id', { status: 400 });
  const o = await orders().get(id, { type: 'json' });
  if (!o || o.status !== 'ready') return new Response('not ready', { status: 404 });
  const mp3 = await songs().get(id, { type: 'arrayBuffer' });
  if (!mp3) return new Response('no audio', { status: 404 });
  const h = { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=3600','accept-ranges':'bytes','x-content-type-options':'nosniff' };
  if (new URL(req.url).searchParams.get('dl')) h['content-disposition'] = `attachment; filename="lozey-${id}.mp3"`;
  const size=mp3.byteLength, range=req.headers.get('range');
  let start=0, end=size-1, status=200;
  if(range && req.method==='GET'){
    const match=/^bytes=(\d*)-(\d*)$/.exec(range);
    if(match && (match[1] || match[2])){
      start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
      if(match[1] && match[2]) end=Math.min(end,Number(match[2]));
      if(start>end || start>=size) return new Response(null,{status:416,headers:{'content-range':'bytes */'+size}});
      h['content-range']='bytes '+start+'-'+end+'/'+size;
      status=206;
    }
  }
  h['content-length']=String(end-start+1);
  return new Response(req.method==='HEAD'?null:status===206?mp3.slice(start,end+1):mp3,{status,headers:h});
};

export const config = { path: '/api/audio' };
