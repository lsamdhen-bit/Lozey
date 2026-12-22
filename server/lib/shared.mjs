// Shared bits for Lozey's functions. Not a function itself (lives outside netlify/functions).
import { getStore } from './store.mjs';
import { timingSafeEqual, createHash } from 'node:crypto';

export const PRICE = 49;
export const STYLES = ['Rigsar pop', 'Rap', 'Boedra folk', 'Acoustic'];
export const OCCS = ['Birthday', 'Farewell', 'Graduation', 'Just because'];
export const MODEL = 'fal-ai/minimax-music/v2.6';

// Style prompts sent to the music model (10 to 2000 characters).
export const STYLE_PROMPT = {
  'Rigsar pop': 'Upbeat, catchy pop party song, playful and cheeky, bright and danceable with a light Bhutanese plucked-string touch, clear lead vocal so every word is easy to hear, big sing-along chorus, fun party vibe, about one minute long.',
  'Rap': 'Playful hip hop roast track, bouncy boom bap beat, cheeky confident rap verses, shouted group hook in the chorus, light and funny, party vibe, about one minute long.',
  'Boedra folk': 'Gentle Bhutanese boedra-style folk song with a playful twist, plucked dranyen lute, soft hand drum, warm singing voice with a teasing smile, sing-along chorus, about one minute long.',
  'Acoustic': 'Light acoustic guitar song, warm and teasing, simple strummed chords, friendly solo vocal, clap-along chorus, cosy birthday party feel, about one minute long.',
  'Lo-fi': 'Chill lo-fi hip hop song, dusty drums, warm keys, soft sung vocal with a smile, playful teasing lyrics, relaxed bedroom pop feel, clear words, about one minute long.',
  'Pop punk': 'Fast fun pop punk song, bright electric guitars, energetic drums, shouty sing-along chorus, cheeky teasing vocal, party energy, clear words, about one minute long.',
  'Reggae': 'Sunny reggae song, offbeat guitar skank, bouncy bass, laid-back cheeky vocal, sing-along chorus, happy summer party feel, clear words, about one minute long.',
  'Trap': 'Hard-hitting trap beat, booming 808 bass, fast hi-hats, confident playful rap vocal roasting a friend, catchy chanted hook, funny not mean, clear words, about one minute long.',
  'EDM': 'Upbeat EDM dance-pop track, big synth drops, four-on-the-floor kick, bright energetic vocal, catchy chant chorus, club party vibe, clear words, about one minute long.',
};

// Same starter blocklist as the page, checked again on the server.
const BLOCK = [
  /\b(fat|fatty|fatso|obese|skinny|ugly|chubby|bald|pimples?|acne|belly|potbelly|dwarf|midget|weight|dark skin|fair skin|big nose|moti|mota|kalu)\b/i,
  /\b(caste|religion|religious|lhotshampa|ngalop|sharchop|tribe|ethnic)\b/i,
  /\b(retard\w*|whore|slut|bitch|bastard|fuck\w*|shit\w*|cunt|fag\w*|chutiya|randi|kutta|kutti)\b/i,
  /\b(suicide|kill|cancer)\b/i,
];
export const blocked = t => BLOCK.some(re => re.test(t));

export const orders = () => getStore({ name: 'lozey-orders', consistency: 'strong' });
export const shots = () => getStore({ name: 'lozey-shots', consistency: 'strong' });
export const songs = () => getStore({ name: 'lozey-songs', consistency: 'strong' });
export const settings = () => getStore({ name: 'lozey-settings', consistency: 'strong' });

export const env = k => (globalThis.__LOZEY_ENV?.[k] ?? globalThis.process?.env?.[k]) || '';
export const json = (body, status = 200) => Response.json(body, { status });
export const ID_RE = /^LZ[A-Z0-9]{4}$/;
// Sticker keys the card accepts (the page holds what each one looks like).
export const STICKERS = ['momo','chilli','cake','party','sleep','clock','fire','crown','dead','heart','cap','hills','ongong','kuzu','zhim','nocap','fivemin','tashi'];

// What a buyer or a friend with the link may see. No screenshot, no fal ids.
export const publicView = o => ({ // never includes wa (the buyer's number) or edit
  id: o.id, status: o.status, title: o.title, lyrics: o.lyrics, name: o.name, nick: o.nick,
  occ: o.occ, style: o.style, bday: o.bday, age: o.age, lock: o.lock,
  price: o.price ?? PRICE, member: !!o.memberId, spice: o.spice || 3, sound: o.sound || null, created: o.created, paidAt: o.paidAt, stickers: Array.isArray(o.stickers) ? o.stickers : [], audio: o.status === 'ready' && (o.hasAudio || o.imported) ? `/api/audio?id=${o.id}` : null,
});

// Admin password check. ADMIN_PASSWORD is Samdhen's. Teammates each get their own secret in Cloudflare,
// named ADMIN_PASSWORD_<NAME> (for example ADMIN_PASSWORD_VISI), so approvals show who did them.
function adminList() {
  const all = { ...(globalThis.process?.env || {}), ...(globalThis.__LOZEY_ENV || {}) };
  const out = [];
  if (String(all.ADMIN_PASSWORD || '').trim()) out.push(['randombhutanese', String(all.ADMIN_PASSWORD).trim()]); // Samdhen's login
  for (const [k, v] of Object.entries(all)) {
    const m = /^ADMIN_PASSWORD_([A-Za-z0-9]+(?:_[A-Za-z0-9]+)*)$/.exec(k);
    // Multi-part names need an explicit role so they cannot inherit finance by accident.
    if (m && m[1].includes('_') && !String(env('LOZEY_ROLES')).split(',').some(pair=>{
      const [user,role]=pair.toLowerCase().split(':').map(s=>s.trim());
      return user===m[1].toLowerCase() && ['owner','strategy','finance','promos'].includes(role);
    })) continue;
    if (m && String(v || '').trim()) out.push([m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), String(v).trim()]);
  }
  return out;
}
// Names of everyone who has a team password set (no passwords), for Samdhen's login list.
export const adminNames = () => adminList().map(([n]) => n);
export function adminWho(req) {
  const list = adminList();
  if (!list.length) return 'unset';
  let got = (req.headers.get('x-admin-pass') || '').trim();
  if(req.headers.get('x-lozey-encoding')==='uri') {
    try { got=decodeURIComponent(got).trim(); } catch { return null; }
  }
  const h = s => createHash('sha256').update(s).digest();
  let who = null;
  for (const [name, pass] of list) if (timingSafeEqual(h(got), h(pass))) {
    if (who && who !== name) return null;
    who = name;
  }
  return who;
}
export function adminOk(req) {
  const w = adminWho(req);
  return w === 'unset' ? 'unset' : w ? 'ok' : 'bad';
}

// ---------- song makers ----------
// fal = MiniMax Music 2.6 ($0.15), lyria = Google Lyria 3.5 ($0.08), acestep = ACE-Step 1.5 on DeepInfra (~$0.001/s).
export const ENGINES = {
  lyria:   { name: 'Google Lyria', key: 'GEMINI_API_KEY', costNu: 7.5, usd: 0.08, where: 'Google AI Studio' },
  acestep: { name: 'ACE-Step', key: 'DEEPINFRA_API_KEY', costNu: 5.5, usd: 0.065, where: 'DeepInfra' },
  fal:     { name: 'MiniMax on fal', key: 'FAL_KEY', costNu: 14, usd: 0.16, where: 'fal' },
};
export const enginesReady = () => Object.keys(ENGINES).filter(e => env(ENGINES[e].key));
// SONG_MAKER (optional) picks the default; otherwise the first one with a key, in the order above.
export const defaultEngine = () => {
  const want = env('SONG_MAKER'), ready = enginesReady();
  return ready.includes(want) ? want : ready[0] || null;
};
// Each song gets its own sound, picked from the chilli level so a mild roast sounds sweet and a hot one hits hard.
// Older orders keep the style they were made with.
export const SOUNDS = {
  mild: ['Acoustic', 'Boedra folk', 'Lo-fi'],
  medium: ['Rigsar pop', 'Pop punk', 'Reggae'],
  hot: ['Rap', 'Trap', 'EDM'],
};
export function pickSound(spice, id) {
  const pool = spice <= 2 ? SOUNDS.mild : spice <= 3 ? SOUNDS.medium : SOUNDS.hot;
  const h = [...String(id || Math.random())].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  return pool[h % pool.length];
}
const prompt = o => STYLE_PROMPT[o.sound] || STYLE_PROMPT[o.style] || STYLE_PROMPT['Rigsar pop'];

async function falClient() {
  const key = env('FAL_KEY');
  if (!key) return null;
  return null; // fal isn't used since the move to Cloudflare
}

// Start a song with an engine. Returns {requestId} for fal, {background:true} for the
// slow ones (the /api/make background function does the work), or {mocked:true} with no key.
export async function startSong(o, engine) {
  if (!engine || !env(ENGINES[engine]?.key)) return { mocked: true };
  if (engine !== 'fal') return { background: true };
  const fal = await falClient();
  const { request_id } = await fal.queue.submit(MODEL, {
    input: { prompt: prompt(o), lyrics: o.lyrics.slice(0, 3500), audio_setting: { format: 'mp3', sample_rate: 44100, bitrate: 128000 } },
  });
  return { requestId: request_id };
}

// Find base64 audio anywhere in a reply (Lyria puts it in steps[].content[] with type "audio").
function findAudio(x) {
  if (!x || typeof x !== 'object') return null;
  if (x.type === 'audio' && typeof x.data === 'string') return x.data;
  if (typeof x.output_audio?.data === 'string') return x.output_audio.data;
  for (const v of Array.isArray(x) ? x : Object.values(x)) { const f = findAudio(v); if (f) return f; }
  return null;
}
const b64 = s => { const buf = Buffer.from(s.replace(/^data:[^,]*,/, ''), 'base64'); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); };

export async function makeWithLyria(o) {
  const input = `${prompt(o)}\nSing these lyrics exactly, in this order, keeping the section tags as structure:\n\n${o.lyrics.slice(0, 3500)}`;
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
    body: JSON.stringify({ model: env('LYRIA_MODEL') || 'lyria-3.5', input }),
  });
  if (!r.ok) throw new Error(`Google said ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const data = findAudio(await r.json());
  if (!data) throw new Error('Google sent no audio back');
  return b64(data);
}

// The words shown on the song page are the words sent to the singer. Section tags go in
// lower case, which is how ACE-Step reads them, and the song is long enough for every line.
export const singable = t => String(t || '').slice(0, 3500).split('\n').map(l => l.trim()).map(l => /^\[[^\]]+\]$/.test(l) ? l.toLowerCase() : l).join('\n');
export const songSeconds = t => { const n = String(t || '').split('\n').filter(l => l.trim() && !/^\[/.test(l.trim())).length; return Math.max(45, Math.min(120, 15 + n * 5)); };
export async function makeWithAceStep(o) {
  const url = 'https://api.deepinfra.com/v1/inference/ACE-Step/acestep-v15-xl-sft';
  const body = { prompt: prompt(o), lyrics: singable(o.lyrics), response_format: 'mp3', duration: songSeconds(o.lyrics) };
  const call = b => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `bearer ${env('DEEPINFRA_API_KEY')}` }, body: JSON.stringify(b) });
  o.directCost = {status:'unconfirmed'};
  o.costNu = null;
  let r = await call(body);
  if (r.status === 422) { delete body.duration; r = await call(body); } // in case "duration" isn't a field there
  if (!r.ok) throw new Error(`DeepInfra said ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const a = (await r.json()).audio;
  if (typeof a !== 'string' || !a) throw new Error('DeepInfra sent no audio back');
  // Without a requested duration we cannot estimate the provider charge.
  if (body.duration) {
    const fx = Number(env('LOZEY_USD_NU'));
    const usdNu = Number.isFinite(fx) && fx > 0 ? fx : 92.58;
    const estimateUsd = body.duration / 1000;
    o.costNu = Math.round(estimateUsd * usdNu * 100) / 100;
    o.directCost = {status:'estimated',seconds:body.duration,usdNu,estimateUsd,estimateNu:o.costNu};
  }
  if (/^https:\/\//.test(a)) { const m = await fetch(a); if (!m.ok) throw new Error('download ' + m.status); return await m.arrayBuffer(); }
  return b64(a);
}

// Mark an order ready with its mp3 kept in Blobs.
// Song credits. An admin types the balance they see on DeepInfra / Google; Lozey takes off
// an estimate for each song made since then, and warns the team when it gets low.
export const LOW_SONGS = 15;
export async function creditState(list) {
  const c = (await settings().get('credits', { type: 'json' }).catch(() => null)) || {};
  if (!list) { const { blobs } = await orders().list(); list = (await Promise.all(blobs.map(b => orders().get(b.key, { type: 'json' })))).filter(Boolean); }
  return Object.keys(ENGINES).filter(e => c[e]).map(e => {
    const s = c[e], direct = list.filter(o => o.engine === e && o.hasAudio && (o.readyAt || 0) > s.at);
    const backups = e==='acestep' ? list.filter(o=>o.backupAttempt>s.at) : [];
    const estimated = backups.filter(o=>o.backupCost?.status==='estimated');
    const directAce = e==='acestep' ? list.filter(o=>o.engine===e && (o.readyAt || o.approvedAt || 0)>s.at && (o.hasAudio || o.status==='failed')) : [];
    const priced = directAce.filter(o=>o.directCost?.status==='estimated');
    const pending = backups.length-estimated.length + directAce.length-priced.length;
    const made = direct.length+estimated.length;
    const directUsd = e==='acestep' ? priced.reduce((sum,o)=>sum+o.directCost.estimateUsd,0) : direct.length*ENGINES[e].usd;
    const spent = directUsd + estimated.reduce((sum,o)=>sum+o.backupCost.estimateUsd,0);
    const left = Math.max(0, s.usd - spent);
    return { id: e, name: ENGINES[e].name, where: ENGINES[e].where, set: s.usd, at: s.at, by: s.by, made, pending, left: +left.toFixed(2), songsLeft: Math.floor(left / ENGINES[e].usd + 1e-9), low: Math.floor(left / ENGINES[e].usd + 1e-9) <= LOW_SONGS, warned: s.warned || 0 };
  });
}
export async function setCredit(engine, usd, by) {
  const c = (await settings().get('credits', { type: 'json' }).catch(() => null)) || {};
  c[engine] = { usd, at: Date.now(), by: by || null };
  await settings().setJSON('credits', c);
}
// After a song: if that engine's credit is low and nobody was told since it was last set, tell the team once.
export async function warnIfLow(engine) {
  const st = (await creditState()).find(x => x.id === engine);
  if (!st || !st.low || st.warned) return;
  const c = (await settings().get('credits', { type: 'json' })) || {};
  if (c[engine]) { c[engine].warned = Date.now(); await settings().setJSON('credits', c); }
  await alertTeam(`Song credits are low: ${st.name} on ${st.where} has about $${st.left.toFixed(2)} left, about ${st.songsLeft} songs. Please tell Samdhen to top up, then type the new balance in Admin.`);
}
export async function saveSong(o, mp3) {
  await songs().set(o.id, mp3);
  o.hasAudio = true; o.status = 'ready'; o.readyAt = Date.now(); delete o.error;
}

// Check a song that is being made. fal: ask fal. Others: the background function finishes
// them; here we only give up after 10 minutes. Returns the updated order.
export async function checkSong(o) {
  if (o.status !== 'making') return o;
  const original=JSON.stringify(o);
  o.checkedAt = Date.now();
  if (o.engine && o.engine !== 'fal') {
    if (Date.now() - (o.approvedAt || 0) > 10 * 60 * 1000) { o.status = 'failed'; o.error = 'No song after 10 minutes. Try again.'; if(!await orders().compareJSON(o.id,original,o)) return orders().get(o.id,{type:'json'}); }
    return o;
  }
  if (!o.falId) return o;
  const fal = await falClient();
  if (!fal) return o;
  const st = await fal.queue.status(MODEL, { requestId: o.falId, logs: false });
  if (st.status === 'COMPLETED') {
    try {
      const res = await fal.queue.result(MODEL, { requestId: o.falId });
      const url = res?.data?.audio?.url;
      if (!url) throw new Error('no audio in result');
      const mp3 = await fetch(url);
      if (!mp3.ok) throw new Error('download ' + mp3.status);
      await saveSong(o, await mp3.arrayBuffer());
    } catch (e) {
      o.status = 'failed'; o.error = String(e.message || e).slice(0, 200);
    }
  } else if (Date.now() - (o.approvedAt || 0) > 15 * 60 * 1000) {
    o.error = 'Still not done after 15 minutes. Check it on fal, or try again.';
  }
  await orders().setJSON(o.id, o);
  return o;
}

// ---------- new order alerts ----------
// The Telegram chat is TELEGRAM_CHAT_ID if set, otherwise the group saved by Admin's "Connect Telegram group".
export async function telegramChat() {
  if (env('TELEGRAM_CHAT_ID')) return env('TELEGRAM_CHAT_ID');
  try { return (await settings().get('telegram', { type: 'json' }))?.chatId || ''; } catch { return ''; }
}

// Admin: find the newest group (or chat) the bot has seen, save it, and send a hello there.
// Telegram buttons: Telegram calls /api/telegram when someone taps Paid or Not paid on an order alert.
// The secret comes from the bot token, so no extra setting is needed, and only Telegram knows it.
export const tgSecret = () => createHash('sha256').update('lozey-tg:' + env('TELEGRAM_BOT_TOKEN')).digest('hex').slice(0, 48);
export async function ensureTgWebhook(origin, force) {
  const token = env('TELEGRAM_BOT_TOKEN');
  if (!token || !/^https:\/\//.test(origin || '')) return 'off';
  const url = origin + '/api/telegram';
  const s = (await settings().get('telegram', { type: 'json' }).catch(() => null)) || {};
  // v2: the webhook also gets group messages and "added to group" notices, so Connect works while it is on.
  const mark = createHash('sha256').update('v2' + url + tgSecret()).digest('hex').slice(0, 16);
  if (!force && s.hook === mark) return 'ok';
  const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url, secret_token: tgSecret(), allowed_updates: ['callback_query', 'message', 'my_chat_member'] }) }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (d.ok) { await settings().setJSON('telegram', { ...s, hook: mark }); return 'set'; }
  console.log('telegram webhook', r?.status, String(d.description || '').slice(0, 120));
  return 'failed';
}

export async function connectTelegram(origin) {
  const token = env('TELEGRAM_BOT_TOKEN');
  if (!token) return { error: 'Add TELEGRAM_BOT_TOKEN in Cloudflare first, then redeploy.' };
  const base = `https://api.telegram.org/bot${token}`;
  // First choice: the newest group the webhook saw (bot added, or /start sent there).
  const seen = await settings().get('telegram-seen', { type: 'json' }).catch(() => null);
  let pick = seen?.id ? { id: seen.id, title: seen.title, type: seen.type } : null;
  if (!pick) {
    // Nothing seen yet: pause the webhook and ask Telegram for recent chats instead.
    await fetch(`${base}/deleteWebhook`).catch(() => {});
    const old = (await settings().get('telegram', { type: 'json' }).catch(() => null)) || {};
    if (old.hook) { delete old.hook; await settings().setJSON('telegram', old).catch(() => {}); }
    const r = await fetch(`${base}/getUpdates`);
    const d = await r.json().catch(() => ({}));
    if (!d.ok) {
      if (origin) await ensureTgWebhook(origin, true).catch(() => {});
      return { error: r.status === 401 ? 'Telegram says the bot token is wrong. Check TELEGRAM_BOT_TOKEN in Cloudflare.' : 'Telegram did not answer. Try again in a minute.' };
    }
    const chats = [];
    for (const u of d.result || []) {
      const c = (u.message || u.my_chat_member || u.channel_post || u.edited_message || {}).chat;
      if (c && !chats.some(x => x.id === c.id)) chats.unshift(c);
    }
    pick = chats.find(c => c.type === 'group' || c.type === 'supergroup') || chats[0] || null;
    if (!pick && origin) await ensureTgWebhook(origin, true).catch(() => {});
  }
  if (!pick) return { error: 'The bot has not seen your group yet. Remove the bot from the group, add it back, then tap Connect again.' };
  const title = pick.title || [pick.first_name, pick.last_name].filter(Boolean).join(' ') || 'your chat';
  await settings().setJSON('telegram', { chatId: String(pick.id), title, at: Date.now() });
  await fetch(`${base}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: pick.id, text: 'Lozey is connected. New orders show up here with the payment screenshot and two buttons: Paid and Not paid.' }) }).catch(() => {});
  if (origin) await ensureTgWebhook(origin, true).catch(() => {});
  return { title };
}
// Telegram: TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (a person or a group, so a team can share it).
// Or ALERT_WEBHOOK_URL: a Slack or Discord incoming webhook. Set either or both in Cloudflare.
// Alerts never block or break an order: they give up after 8 seconds and swallow errors.
const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

// orderId: add Paid / Not paid buttons that check the payment from Telegram.
export const tgButtons = id => ({ inline_keyboard: [[{ text: '\u2713 Paid', callback_data: 'ok:' + id }, { text: '\u2717 Not paid', callback_data: 'no:' + id }]] });
export async function alertTeam(text, shotDataUrl, orderId) {
  const jobs = [];
  const token = env('TELEGRAM_BOT_TOKEN'), chat = await telegramChat();
  if (token && chat) {
    const base = `https://api.telegram.org/bot${token}`;
    const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(shotDataUrl || '');
    if (m) {
      const fd = new FormData();
      fd.append('chat_id', chat);
      fd.append('caption', text.slice(0, 1000));
      fd.append('photo', new Blob([Buffer.from(m[2], 'base64')], { type: m[1] }), 'payment.' + m[1].split('/')[1]);
      if (orderId) fd.append('reply_markup', JSON.stringify(tgButtons(orderId)));
      jobs.push(fetch(`${base}/sendPhoto`, { method: 'POST', body: fd }));
    } else {
      jobs.push(fetch(`${base}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, ...(orderId ? { reply_markup: tgButtons(orderId) } : {}) }) }));
    }
  }
  const hook = env('ALERT_WEBHOOK_URL');
  if (/^https:\/\//.test(hook)) {
    jobs.push(fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text.slice(0, 1900) }) }));
  }
  if (!jobs.length) return 'off';
  const res = await withTimeout(Promise.allSettled(jobs), 8000);
  if (!res) { console.log('alert timed out'); return 'timeout'; }
  for (const r of res) if (r.status === 'rejected' || !r.value.ok) console.log('alert failed', r.status === 'rejected' ? String(r.reason).slice(0, 120) : r.value.status);
  return 'sent';
}
