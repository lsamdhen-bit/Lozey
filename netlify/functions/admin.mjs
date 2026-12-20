// Samdhen only: list orders, approve (starts the song), reject, check, retry, and make a test song.
// Needs the header x-admin-pass to match ADMIN_PASSWORD, which he sets in Netlify's settings.
import { orders, json, ID_RE, adminOk, adminWho, startSong, checkSong, ENGINES, enginesReady, defaultEngine, shots, settings, connectTelegram, env, creditState, setCredit, alertTeam } from '../lib/shared.mjs';

const TEST_LYRICS = `[Intro]
Oi oi, it's Pema's day, kuzu zangpo la

[Verse]
Pema said "five minutes", that was half past two
Still "on the way", and the momos turned to glue
Sleeps through every class like it's a paid job
Main character energy, still late, no cap

[Chorus]
Tashi delek, Pema, take a bow
We'd roast you more but the cake is here now
Ema datshi on the side, zhim bay
Happy birthday, Pema, ong ong, okay

[Outro]
Kadrinchey la for always being late
Love you anyway, Pema, happy birthday`;

async function begin(req, o, engine) {
  o.approvedBy = adminWho(req) || null;
  const r = await startSong(o, engine).catch(e => ({ error: String(e.message || e).slice(0, 200) }));
  o.approvedAt = Date.now(); o.engine = engine || null; delete o.startedAt; delete o.falId;
  if (engine) o.costNu = ENGINES[engine].costNu;
  if (r.error) { o.status = 'failed'; o.error = r.error; }
  else if (r.mocked) { o.status = 'ready'; o.hasAudio = false; o.mocked = true; o.readyAt = Date.now(); o.costNu = 0; }
  else { o.status = 'making'; delete o.error; if (r.requestId) o.falId = r.requestId; }
  await orders().setJSON(o.id, o);
  if (r.background) {
    // Hand the slow work to the background function; it answers 202 straight away.
    await fetch(new URL('/api/make', req.url), {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-pass': req.headers.get('x-admin-pass') || '' },
      body: JSON.stringify({ id: o.id }),
    }).catch(e => { o.status = 'failed'; o.error = 'Could not start the song maker: ' + e.message; return orders().setJSON(o.id, o); });
  }
  return o;
}

export default async (req) => {
  const ok = adminOk(req);
  if (ok === 'unset') return json({ error: 'ADMIN_PASSWORD is not set in Netlify yet' }, 501);
  if (ok !== 'ok') return json({ error: 'wrong password' }, 401);

  if (req.method === 'GET') {
    const { blobs } = await orders().list();
    const list = (await Promise.all(blobs.map(b => orders().get(b.key, { type: 'json' })))).filter(Boolean);
    list.sort((a, b) => (b.paidAt || b.created) - (a.paidAt || a.created));
    const withShots = await Promise.all(list.map(async o =>
      o.status === 'checking' ? { ...o, shot: await shots().get(o.id) } : o));
    const ready = enginesReady();
    const tg = await settings().get('telegram', { type: 'json' }).catch(() => null);
    const telegram = { token: !!env('TELEGRAM_BOT_TOKEN'), chat: env('TELEGRAM_CHAT_ID') ? 'the chat set in Netlify' : (tg?.title || null) };
    const credits = await creditState(list).catch(() => []);
    return json({ me: adminWho(req), telegram, credits, orders: withShots, engines: ready.map(e => ({ id: e, name: ENGINES[e].name, costNu: ENGINES[e].costNu })), defaultEngine: defaultEngine(), falReady: ready.length > 0 });
  }
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);

  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const engine = b.engine && ENGINES[b.engine] ? (enginesReady().includes(b.engine) ? b.engine : null) : defaultEngine();
  if (b.engine && !engine) return json({ error: `${ENGINES[b.engine]?.name || b.engine} has no key in Netlify yet` }, 409);

  if (b.action === 'telegram') {
    const t = await connectTelegram().catch(e => ({ error: String(e.message || e).slice(0, 160) }));
    return json(t, t.error ? 409 : 200);
  }

  if (b.action === 'credits') {
    // Any admin types the balance they see on the song maker's billing page (in US dollars).
    const e = ENGINES[b.engine] ? b.engine : null, usd = Number(b.usd);
    if (!e || !(usd >= 0 && usd < 10000)) return json({ error: 'pick a song maker and type the dollars you see, like 9.50' }, 400);
    const who = adminWho(req) || 'An admin';
    await setCredit(e, Math.round(usd * 100) / 100, who);
    try { await alertTeam(`${who} set ${ENGINES[e].name} credit to $${usd.toFixed(2)} (about ${Math.floor(usd / ENGINES[e].usd)} songs).`); } catch {}
    return json({ credits: await creditState() });
  }

  if (b.action === 'test') {
    // A test song that nobody paid for, so you can hear each song maker.
    const id = 'LZT' + Math.random().toString(36).slice(2, 5).toUpperCase().padEnd(3, '0');
    const o = { id, test: true, name: 'Pema', nick: 'Momo Queen', title: `Test: ${engine ? ENGINES[engine].name : 'no song maker'}`,
      lyrics: TEST_LYRICS, occ: 'Birthday', style: ['Rigsar pop', 'Rap', 'Boedra folk', 'Acoustic'].includes(b.style) ? b.style : 'Rigsar pop',
      bday: '', age: '', lock: false, status: 'checking', created: Date.now(), paidAt: Date.now() };
    return json(await begin(req, o, engine));
  }

  if (!ID_RE.test(b.id || '')) return json({ error: 'bad id' }, 400);
  let o = await orders().get(b.id, { type: 'json' });
  if (!o) return json({ error: 'not found' }, 404);

  if (b.action === 'reject' && o.status === 'checking') {
    o.status = 'rejected'; o.rejectedBy = adminWho(req) || null;
  } else if ((b.action === 'approve' && o.status === 'checking') || (b.action === 'retry' && o.status === 'failed')) {
    return json(await begin(req, o, engine));
  } else if (b.action === 'check') {
    return json(await checkSong(o));
  } else {
    return json({ error: `can't ${b.action} an order that is ${o.status}` }, 409);
  }
  await orders().setJSON(o.id, o);
  return json(o);
};

export const config = { path: '/api/admin' };
