// Writes the lyrics with Claude. Needs ANTHROPIC_API_KEY, set by Samdhen in Netlify settings (optional: without it the page uses its offline writer).
export default async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return new Response('No key yet', { status: 501 });
  const { prompt } = await req.json();
  if (typeof prompt !== 'string' || prompt.length > 4000) return new Response('Bad prompt', { status: 400 });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-haiku-5-5',
      max_tokens: 800,
      system: 'You write short, playful roast songs between friends. Reply with JSON only.',
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!r.ok) return new Response('Lyrics failed', { status: 502 });
  const data = await r.json();
  const text = (data.content || []).map(b => b.text || '').join('');
  try {
    const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    return Response.json({ title: String(j.title || ''), lyrics: String(j.lyrics || ''), too_mean: !!j.too_mean });
  } catch { return new Response('Bad lyrics', { status: 502 }); }
};
export const config = { path: '/api/lyrics' };
