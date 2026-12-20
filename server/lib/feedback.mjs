// Feedback loop: everything people say about Lozey lands in one list, gets a priority, and nothing gets
// built until both Samdhen and Visi say yes. Not a function itself.
//   Sources: buyer feedback (stars + text), Dheytshen posts tagged feedback, and team ideas added in Admin.
//   Priority: 1 Fix now (something broken, money, 1-2 stars), 2 Soon (3 stars, or liked by 3+), 3 Later.
//   Status: waiting -> approved (both said yes) -> built, or "not now" (either said no).
import { getStore } from './store.mjs';
import { randomBytes } from 'node:crypto';
import { promos } from './club.mjs';

export const ideas = () => getStore({ name: 'lozey-ideas', consistency: 'strong' });
export const OWNER = 'randombhutanese';
export const APPROVERS = [OWNER, 'Visi'];
export const PRIO = { 1: 'Fix now', 2: 'Soon', 3: 'Later' };
const BROKEN = /\b(not work|doesn'?t work|didn'?t (get|work|come)|can'?t|cannot|broken|bug|error|crash|stuck|wrong|never (got|came)|no song|paid but|refund|slow|lost|missing|fail)/i;

export function autoPrio(text, stars, likes) {
  if (BROKEN.test(text || '') || (stars && stars <= 2)) return 1;
  if ((stars && stars === 3) || (likes || 0) >= 3) return 2;
  return 3;
}
const stateOf = d => d.built ? 'built' : d.no ? 'no' : APPROVERS.every(a => d.yes?.[a]) ? 'approved' : 'waiting';

// The whole list, newest decisions merged in. Each item: key, src, from, text, stars, likes, prio, auto, yes, no, note, state.
export async function collect() {
  const out = [];
  const ps = (await promos().entriesJSON()).filter(([k])=>/^(feedback:|note:)/.test(k)).map(([,v])=>v).filter(p=>p.kind==='feedback'||(p.kind==='note'&&p.tag==='feedback'));
  const is = Object.fromEntries(await ideas().entriesJSON());
  for (const p of ps) {
    const d = is[p.key] || {};
    const auto = autoPrio(p.text, p.stars, p.likes);
    out.push({ key: p.key, src: p.kind === 'feedback' ? 'Buyer' : 'Dheytshen', from: String(p.name || '').split(' ')[0], text: p.text || '', stars: p.stars || 0,
      likes: p.likes || 0, at: p.at, auto, prio: d.prio || auto, yes: d.yes || {}, no: d.no || null, note: d.note || '', built: d.built || null, state: stateOf(d) });
  }
  for (const [k, d] of Object.entries(is)) {
    if (!k.startsWith('team:')) continue;
    out.push({ key: k, src: 'Team', from: d.from, text: d.text, stars: 0, likes: 0, at: d.at, auto: d.auto, prio: d.prio || d.auto,
      yes: d.yes || {}, no: d.no || null, note: d.note || '', built: d.built || null, state: stateOf(d) });
  }
  return out.sort((a, b) => a.prio - b.prio || b.at - a.at);
}

export async function addIdea(from, text) {
  const key = 'team:' + randomBytes(5).toString('hex');
  const d = { from, text, at: Date.now(), auto: autoPrio(text, 0, 0), yes: {} };
  if(!await ideas().compareJSON(key,null,d)) throw Error("Could not save idea. Please try again.");
  return key;
}

// A decision by Samdhen or Visi. act: yes (with a short build note), no, prio, built, reopen.
export async function decide(key, who, act, b = {}) {
  if (!/^(team:[0-9a-f]{10}|feedback:LZ[A-Z0-9]{4}|note:[0-9a-f]{10})$/.test(key || '')) return { error: 'bad key', status: 400 };
  if (!key.startsWith('team:') && !(await promos().get(key))) return { error: 'not found', status: 404 };
  const saved = await ideas().get(key,{type:'json'}), before = saved ? JSON.stringify(saved) : null;
  const d = saved || {yes:{}};
  if (key.startsWith('team:') && !d.text) return { error: 'not found', status: 404 };
  d.yes = d.yes || {};
  const name = APPROVERS.find(a => a.toLowerCase() === String(who || '').toLowerCase());
  if (act === 'prio') { const p = Number(b.prio); if (![1, 2, 3].includes(p)) return { error: 'priority is 1, 2 or 3', status: 400 }; d.prio = p; }
  else if (act === 'yes' || act === 'no') {
    if (!name) return { error: 'Only Samdhen and Visi decide what gets built.', status: 403 };
    if (act === 'yes') { d.yes[name] = Date.now(); d.no = null; const n = String(b.note || '').trim().slice(0, 160); if (n) d.note = n; if (!d.note) return { error: 'Add a short note on what to build.', status: 400 }; }
    else { d.no = { by: name, at: Date.now(), why: String(b.why || '').slice(0, 120) }; d.yes = {}; }
  }
  else if (act === 'built') { if (stateOf(d) !== 'approved') return { error: 'Both Samdhen and Visi need to say yes first.', status: 409 }; d.built = { by: who, at: Date.now() }; }
  else if (act === 'reopen') { d.no = null; d.built = null; d.yes = {}; }
  else return { error: 'unknown', status: 400 };
  if(!await ideas().compareJSON(key,before,d)) return {error:'Another teammate updated this idea. Refresh and review it.',status:409};
  return { state: stateOf(d) };
}
