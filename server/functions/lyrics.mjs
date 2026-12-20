import { env } from '../lib/shared.mjs';
// Writes the lyrics with AI. Uses GEMINI_API_KEY (already set for Lyria) with Google's cheapest
// Flash-Lite models, about Nu 0.2 a lyric. Falls back to ANTHROPIC_API_KEY if that is set instead.
// With neither key, it answers 501 and the page uses its offline writer.
const SYSTEM = 'You write short, playful roast songs between friends. Reply with JSON only.';
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'];

function parse(text) {
  const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  if (!j.lyrics) throw new Error('no lyrics');
  return { title: String(j.title || '').slice(0, 80), lyrics: String(j.lyrics), too_mean: !!j.too_mean };
}

async function viaGemini(key, prompt) {
  for (const model of GEMINI_MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4096, temperature: 1 },
        }),
      });
      if (!r.ok) { console.log('lyrics', model, r.status, (await r.text()).slice(0, 300)); continue; }
      const data = await r.json();
      const c = data.candidates?.[0];
      const text = (c?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
      try { return { ...parse(text), src: 'Gemini' }; }
      catch (e) { console.log('lyrics', model, 'unreadable reply', c?.finishReason, text.length); }
    } catch (e) { console.log('lyrics', model, 'error', String(e).slice(0, 200)); }
  }
  return null;
}

async function viaClaude(key, prompt) {
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 800, system: SYSTEM, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!r.ok) return null;
    const data = await r.json();
    return { ...parse((data.content || []).map(b => b.text || '').join('')), src: 'Claude' };
  } catch { return null; }
}

export default async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const gemini = env('GEMINI_API_KEY');
  const claude = env('ANTHROPIC_API_KEY');
  if (!gemini && !claude) return new Response('No key yet', { status: 501 });
  let prompt;
  try { ({ prompt } = await req.json()); } catch { return new Response('Bad prompt', { status: 400 }); }
  if (typeof prompt !== 'string' || prompt.length > 4000) return new Response('Bad prompt', { status: 400 });
  const out = (gemini && await viaGemini(gemini, prompt)) || (claude && await viaClaude(claude, prompt));
  return out ? Response.json(out) : new Response('Lyrics failed', { status: 502 });
};
export const config = { path: '/api/lyrics' };
