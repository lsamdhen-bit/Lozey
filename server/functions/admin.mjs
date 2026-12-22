import { createHash } from 'node:crypto';
import { localMode, enqueue, backup } from './local.mjs';
import { financeReferences, resolveFailure } from '../lib/refunds.mjs';
// The team's Admin: orders and approvals, money, song credits, promos and settings.
// Needs the header x-admin-pass to match ADMIN_PASSWORD (Samdhen) or an ADMIN_PASSWORD_<NAME> (a teammate).
// What each person can see and do depends on their role (see roleOf in lib/club.mjs).
import { orders, songs, json, ID_RE, blocked, adminOk, adminWho, adminNames, startSong, checkSong, ENGINES, enginesReady, defaultEngine, shots, settings, connectTelegram, ensureTgWebhook, env, creditState, setCredit, alertTeam } from '../lib/shared.mjs';

// A tap on Paid / Not paid in the Telegram group reaches here from /api/telegram, which logs in as the owner
// and names the person who tapped. Only the owner login can name someone else.
function whoDid(req) {
  let raw = req.headers.get('x-tg-by') || ''; try { raw = decodeURIComponent(raw); } catch { raw = ''; }
  const me = adminWho(req), by = raw.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40);
  return by && roleOf(me) === 'owner' ? `${by} (Telegram)` : me;
}
import { members, promos, pics, rules, setRules, roleOf, can, areasFor } from '../lib/club.mjs';
import { collect, addIdea, decide } from '../lib/feedback.mjs';
import { makeSong, STALE_MS } from './make.mjs';

// Count a paid member song once, even across remakes.
async function countForMember(o) {
  if (o.test || !o.memberId || o.counted) return;
  // Keep concurrent credit returns and sign-ins intact. Promotional rewards are paused.
  const addPaid = o.price > 0 ? 1 : 0;
  const result = await globalThis.__LOZEY_DB.prepare(
    "UPDATE kv SET v=json_set(v,'$.songs',coalesce(json_extract(v,'$.songs'),0)+1,'$.paid',coalesce(json_extract(v,'$.paid'),0)+?),at=? WHERE s='lozey-members' AND k=?"
  ).bind(addPaid,Date.now(),o.memberId).run();
  if (result.meta.changes === 1) o.counted = true;
}
// Only for rejected proof. This returns account benefits, never a bank payment.
async function refundMember(o) {
  if (!o.memberId || o.refunded) return;
  const result = await globalThis.__LOZEY_DB.prepare(
    "UPDATE kv SET v=json_set(v,'$.credit',coalesce(json_extract(v,'$.credit'),0)+?,'$.free',coalesce(json_extract(v,'$.free'),0)+?),at=? WHERE s='lozey-members' AND k=?"
  ).bind(o.creditUsed||0,o.freeUsed?1:0,Date.now(),o.memberId).run();
  if (result.meta.changes === 1) o.refunded = true;
}
const STRIP = ({ shot, wa, lyrics, edit, submission, local, backupLock, refund, remakes, memberId, ...rest }) => ({
  ...rest, memberId: !!memberId,
  ...(refund ? {refund:{state:refund.state,amount:refund.amount,completedAt:refund.completedAt}} : {})
});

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

const changed=()=>json({error:'Another teammate updated this item. Review the latest status.'},409);
async function begin(req, o, engine, remake = null) {
  if (localMode()) return enqueue(o, whoDid(req), countForMember, remake);
  const before=JSON.stringify(o);
  if (remake) o.remakes = [...(o.remakes || []),remake];
  const actor=whoDid(req) || null;
  if(o.status==='failed') o.retriedBy=actor;
  o.approvedBy ||= actor;
  const original=o.test && o.status==='checking' ? null : before;
  o.status='making'; o.approvedAt=Date.now(); o.engine=engine; o.startedAt=o.approvedAt;
  if(!await orders().compareJSON(o.id,original,o)) return changed();
  const claimed = JSON.stringify(o);
  await countForMember(o).catch(e => console.log('loyalty', String(e).slice(0, 120)));
  const r = await startSong(o, engine).catch(e => ({ error: String(e.message || e).slice(0, 200) }));
  o.approvedAt = Date.now(); o.engine = engine || null; delete o.startedAt; delete o.falId;
  if (engine) o.costNu = ENGINES[engine].costNu;
  if (r.error) { o.status = 'failed'; o.error = r.error; }
  else if (r.mocked) { o.status = 'ready'; o.hasAudio = false; o.mocked = true; o.readyAt = Date.now(); o.costNu = 0; }
  else { o.status = 'making'; delete o.error; if (r.requestId) o.falId = r.requestId; }
  if (!await orders().compareJSON(o.id,claimed,o)) return changed();
  if (r.background) {
    // The slow work runs after this answer goes back. If it gets cut off, checkSong restarts it.
    const run = makeSong(o.id, new URL(req.url).origin).catch(e => console.log('make', String(e).slice(0, 160)));
    if (globalThis.__waitUntil) globalThis.__waitUntil(run); else await run;
  }
  return json(o);
}


// Team login record: when each person last opened the Team page and how many separate visits.
// A visit is counted after 30 minutes away. Only Samdhen's login can see it.
async function noteLogin(me) {
  if (!me || me === 'unset') return;
  const now = Date.now();
  const all = (await settings().get('logins', { type: 'json' }).catch(() => null)) || {};
  const r = all[me] || { first: now, last: 0, visits: 0 };
  if (now - r.last < 10 * 60e3) return;
  if (now - r.last > 30 * 60e3) r.visits = (r.visits || 0) + 1;
  r.last = now; all[me] = r;
  await settings().setJSON('logins', all);
}

export default async (req) => {
  const ok = adminOk(req);
  if (ok === 'unset') return json({ error: 'ADMIN_PASSWORD is not set in Cloudflare yet' }, 501);
  if (ok !== 'ok') return json({ error: 'wrong password' }, 401);

  const me = adminWho(req), role = roleOf(me);
  // Unmapped team login names retain existing access, but never inherit refund privileges.
  const canRefund = roleOf(me,null) === 'finance';
  if (req.method === 'GET') {
    const url = new URL(req.url);
    if(url.searchParams.has('proof')){
      if(!can(role,'orders')) return json({error:'Order access required'},403);
      const id=url.searchParams.get('proof');
      if(!ID_RE.test(id)) return json({error:'Invalid code'},400);
      const shot=await shots().get(id);
      return Response.json(shot?{shot}:{error:'No screenshot saved for this order'},{status:shot?200:404,headers:{'cache-control':'no-store'}});
    }
    await noteLogin(me).catch(e => console.log('login log', String(e).slice(0, 120)));
    const scopes=['lozey-members','lozey-promos','lozey-settings'];
    if(can(role,'money') || can(role,'orders')) scopes.push('lozey-orders');
    if(can(role,'feedback')) scopes.push('lozey-ideas');
    const teamRules=await rules();
    const stamps=await globalThis.__LOZEY_DB.prepare('SELECT s,k,at FROM kv WHERE s IN ('+scopes.map(()=>'?').join(',')+') ORDER BY s,k').bind(...scopes).all();
    const revision=createHash('sha256').update(JSON.stringify([me,role,canRefund,stamps.results])).digest('hex');
    if(url.searchParams.get('since')===revision) return new Response(null,{status:304,headers:{'Cache-Control':'private, no-store'}});
    await ensureTgWebhook(new URL(req.url).origin).catch(() => {});
    const list = can(role,'money') || can(role,'orders') ? (await orders().entriesJSON()).map(([,o])=>o) : [];
    list.sort((a, b) => (b.paidAt || b.created) - (a.paidAt || a.created));
    const out = { revision, me, role, canRefund, areas: areasFor(role), rules: teamRules, slang: (await settings().get('slang', { type: 'json' }).catch(() => null)) || null };
    if (can(role,'orders')) {
      const first=list.filter(o=>!o.test && o.status==='checking').sort((a,b)=>(a.paidAt||a.created)-(b.paidAt||b.created))[0];
      const refs = canRefund ? await financeReferences() : {};
      out.orders=list.map(({edit,submission,local,backupLock,...o}) =>
        refs[o.id] ? {...o, transferReference:refs[o.id]} : o);
      if(first) out.orders.find(o=>o.id===first.id).shot=await shots().get(first.id);
    }
    else if (can(role, 'money')) out.orders = list.map(STRIP);
    if (role === 'owner') out.logins = { seen: (await settings().get('logins', { type: 'json' }).catch(() => null)) || {}, team: adminNames() };
    if (can(role, 'credits')) out.credits = await creditState(list).catch(() => []);
    if (can(role, 'orders') || can(role, 'tools')) {
      if (localMode()) Object.assign(out,{engines:[{id:'local',name:'Local ACE-Step',costNu:0}],defaultEngine:'local',falReady:true});
      else {
      const ready = enginesReady();
      Object.assign(out, { engines: ready.map(e => ({ id: e, name: ENGINES[e].name, costNu: ENGINES[e].costNu })), defaultEngine: defaultEngine(), falReady: ready.length > 0 });
      }
    }
    if (can(role, 'tools')) {
      const tg = await settings().get('telegram', { type: 'json' }).catch(() => null);
      out.telegram = { token: !!env('TELEGRAM_BOT_TOKEN'), chat: env('TELEGRAM_CHAT_ID') ? 'the chat set in Cloudflare' : (tg?.title || null) };
    }
    const ms = (await members().entriesJSON()).map(([,m])=>m);
    out.club = { members: ms.length, week: ms.filter(m => Date.now() - m.joined < 7 * 864e5).length };
    const ps = (await promos().entriesJSON()).map(([,p])=>p).sort((a, b) => b.at - a.at);
    out.club.pending = ps.filter(p => p.status === 'pending').length;
    out.club.onWall = ps.filter(p => (p.kind === 'post' || p.kind === 'note') && p.status === 'ok').length;
    if (can(role, 'promos')) {
      out.promos = await Promise.all(ps.filter(p=>p.status==="pending").concat(ps.filter(p=>p.status!=="pending").slice(0,60)).map(async p => ({ ...p, shot: p.status === 'pending' ? p.shot : undefined,
        pic: p.kind === 'note' && p.hasPic ? (p.status === 'pending' ? await pics().get(p.id) : `/api/wall?pic=${p.id}`) : undefined })));
      out.memberList = ms.sort((a, b) => b.joined - a.joined).slice(0, 200).map(m => ({ name: m.name, credit: m.credit, paid: m.paid, free: m.free, songs: m.songs, joined: m.joined }));
    }
    if (can(role, 'feedback')) out.feedback = await collect().catch(e => { console.log('feedback', String(e).slice(0, 120)); return []; });
    return Response.json(out,{headers:{'Cache-Control':'private, no-store'}});
  }
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);

  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const need = { idea: 'overview', 'fb-yes': 'feedback', 'fb-no': 'feedback', 'fb-prio': 'feedback', 'fb-built': 'feedback', 'fb-reopen': 'feedback', telegram: 'tools', 'import-old': 'tools', test: 'tools', credits: 'credits', rules: 'settings', 'promo-ok': 'promos', 'promo-no': 'promos', slang: can(role, 'settings') ? 'settings' : 'promos' }[b.action] || 'orders';
  if (!can(role, need)) return json({ error: `Your login (${role}) can't do that. Ask Samdhen.` }, 403);

  if (b.action === 'idea') {
    // Any teammate can add an idea or a problem they noticed. It waits for Samdhen and Visi like member feedback.
    const text = typeof b.text === 'string' ? b.text.replace(/\s+/g, ' ').trim().slice(0, 280) : '';
    if (text.length < 8) return json({ error: 'Write a little more, at least a short sentence.' }, 400);
    if (blocked(text)) return json({ error: 'Keep it kind, please.' }, 422);
    await addIdea(me || 'Team', text);
    try { await alertTeam(`${me || 'A teammate'} added a Lozey idea for Samdhen and Visi: ${text.slice(0, 120)}`); } catch {}
    return json({ ok: true }, 201);
  }
  if (b.action?.startsWith?.('fb-')) {
    const r = await decide(b.key, me, b.action.slice(3), b);
    return r.error ? json({ error: r.error }, r.status) : json(r);
  }

  if (b.action === 'slang') {
    // The slang list the lyric writer uses: one "word = meaning" per line. Empty text goes back to the starter list.
    const text = typeof b.text === 'string' ? b.text.split('\n').map(l => l.trim()).filter(l => l && l.length <= 80).slice(0, 80).join('\n') : '';
    if (text && blocked(text)) return json({ error: 'One of those words is on the too-mean list. Take it out and save again.' }, 422);
    const v = text ? { text, by: me, at: Date.now() } : null;
    if (v) await settings().setJSON('slang', v); else await settings().delete?.('slang');
    return json({ slang: v });
  }

  if (b.action === 'rules') {
    const r = await setRules(b);
    try { await alertTeam(`${me} changed Lozey prices and rewards: guest Nu ${r.guest}, member Nu ${r.member}, promotional rewards paused`); } catch {}
    return json({ rules: r });
  }

  if (b.action === 'promo-ok' || b.action === 'promo-no') {
    if (!/^((share|feedback|post):LZ[A-Z0-9]{4}|note:[0-9a-f]{10})$/.test(b.key || '')) return json({ error: 'bad key' }, 400);
    const p = await promos().get(b.key, { type: 'json' });
    if (!p) return json({ error: 'not found' }, 404);
    const prior=JSON.stringify(p);
    let rewarded;
    if (p.status !== 'pending' && !((p.kind === 'post' || p.kind === 'note') && b.action === 'promo-no')) return json({ error: `already ${p.status}` }, 409);
    const r = await rules();
    if (b.action === 'promo-ok') {
      p.status = 'ok'; p.okAt = Date.now(); p.by = me;
      if ((p.kind === 'share' && r.share) || (p.kind === 'feedback' && r.feedback)) {
        const m = await members().get(p.phone, { type: 'json' });
        if (!m) return json({ error: 'member not found' }, 404);
        p.nu = p.kind === 'share' ? r.share : r.feedback;
        m.credit = (m.credit || 0) + p.nu;
        rewarded=m;
      }
    } else { p.status = 'no'; p.by = me; p.why = typeof b.why === 'string' ? b.why.slice(0, 120) : ''; }
    delete p.shot;
    if(!await promos().compareJSON(b.key,prior,p)) return changed();
    if(rewarded) await members().setJSON(rewarded.phone,rewarded);
    return json(p);
  }

  if (['refund-open','refund-complete','restore-benefit'].includes(b.action)) {
    if (!canRefund || req.headers.get('x-tg-by')) return json({error:'Use your individual Finance login.'},403);
    if (typeof b.id !== 'string' || !ID_RE.test(b.id)) return json({error:'Invalid order code.'},400);
    const order = await orders().get(b.id,{type:'json'});
    if (!order || order.id !== b.id) return json({error:'Order missing.'},404);
    return resolveFailure(order,b,me);
  }

  const engine = localMode() ? "local" : b.engine && ENGINES[b.engine] ? (enginesReady().includes(b.engine) ? b.engine : null) : defaultEngine();
  if(!engine && ['approve','retry','test'].includes(b.action)) return json({error:'Song generation is unavailable. Keep the payment pending until a song maker is connected.'},503);
  if (b.engine && !engine) return json({ error: `${ENGINES[b.engine]?.name || b.engine} has no key in Cloudflare yet` }, 409);

  if (b.action === 'import-old') {
    // Owner only: copy orders and their songs from the old Lozey copy at lozey.pages.dev, by order code.
    if (roleOf(adminWho(req)) !== 'owner') return json({ error: 'Only Samdhen can bring back old orders.' }, 403);
    const ids = [...new Set(String(b.ids || '').toUpperCase().match(/LZ[A-Z0-9]{4}/g) || [])].slice(0, 30);
    if (!ids.length) return json({ error: 'Paste the old order codes, like LZB3XN.' }, 400);
    const OLD = 'https://lozey.pages.dev', done = [], skipped = [], missing = [];
    for (const id of ids) {
      if (await orders().get(id)) { skipped.push(id); continue; }
      const r = await fetch(`${OLD}/api/orders?id=${id}`).catch(() => null);
      if (!r || !r.ok) { missing.push(id); continue; }
      const o = await r.json().catch(() => null); if (!o || o.id !== id) { missing.push(id); continue; }
      if (o.audio) {
        const a = await fetch(`${OLD}/api/audio?id=${id}`).catch(() => null);
        if (a && a.ok) { await songs().set(id, await a.arrayBuffer()); o.hasAudio = true; }
      }
      delete o.audio;
      if (!await orders().compareJSON(id,null,{...o, imported:'old site', approvedBy:o.status==='ready'?'Old site':undefined,counted:true})) {
        skipped.push(id); continue;
      }
      done.push(id);
    }
    return json({ done, skipped, missing });
  }

  if (b.action === 'telegram') {
    const t = await connectTelegram(new URL(req.url).origin).catch(e => ({ error: String(e.message || e).slice(0, 160) }));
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
    // Device tests never fall through to a paid engine.
    if (b.device && (!localMode() || !['mac','pc'].includes(b.device)))
      return json({error:'Local test unavailable'},409);
    const id = 'LZT' + Math.random().toString(36).slice(2, 5).toUpperCase().padEnd(3, '0');
    const o = { id, test: true, ...(b.device ? {testDevice:b.device} : {}), name: 'Pema', nick: 'Momo Queen', title: `Test: ${engine === 'local' ? (b.device==='pc'?'Desktop':b.device==='mac'?'Mac':'Local ACE-Step') : engine ? ENGINES[engine].name : 'no song maker'}`,
      lyrics: TEST_LYRICS, occ: 'Birthday', style: ['Rigsar pop', 'Rap', 'Boedra folk', 'Acoustic'].includes(b.style) ? b.style : 'Rigsar pop',
      bday: '', age: '', lock: false, status: 'checking', created: Date.now(), paidAt: Date.now() };
    return b.device ? enqueue(o,whoDid(req),async()=>{}) : begin(req, o, engine);
  }

  if (!ID_RE.test(b.id || '')) return json({ error: 'bad id' }, 400);
  let o = await orders().get(b.id, { type: 'json' });
  if (!o) return json({ error: 'not found' }, 404);

  if ((b.action === 'retry' || b.action === 'backup') && o.refund)
    return json({error:'This order has a refund or benefit return. Do not retry.'},409);
  const paidRetry = o.status==='failed' && !o.test && o.price>0 && ['retry','backup'].includes(b.action);
  if (paidRetry && b.buyerAgreed !== true)
    return json({error:'Confirm the customer wants a free remake and has agreed on a new delivery time.'},400);
  const remake = paidRetry ? {at:Date.now(),by:me,buyerAgreed:true} : null;
  if (b.action === 'backup' && role === 'owner') return backup(o,remake);
  if (b.action === 'reject' && o.status === 'checking') {
    const before=JSON.stringify(o);
    o.status = 'rejected'; o.rejectedBy = whoDid(req) || null;
    if(!await orders().compareJSON(o.id,before,o)) return changed();
    await refundMember(o).catch(e => console.log('refund', String(e).slice(0, 120)));
  } else if ((b.action === 'approve' && o.status === 'checking') || (b.action === 'retry' && o.status === 'failed')) {
    return begin(req, o, engine, remake);
  } else if (b.action === 'check') {
    const c = await checkSong(o);
    if (c.status === 'making' && c.engine && c.engine !== 'local' && c.engine !== 'fal' && (!c.startedAt || Date.now() - c.startedAt > STALE_MS)) {
      const run = makeSong(c.id, new URL(req.url).origin).catch(() => {});
      if (globalThis.__waitUntil) globalThis.__waitUntil(run);
    }
    return json(c);
  } else {
    return json({ error: `can't ${b.action} an order that is ${o.status}` }, 409);
  }
  await orders().setJSON(o.id, o);
  return json(o);
};

export const config = { path: '/api/admin' };
