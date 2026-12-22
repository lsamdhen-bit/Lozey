// Lozey Club, rewards, the Wall and team roles. Not a function itself.
import { getStore } from './store.mjs';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { settings, PRICE, env } from './shared.mjs';

export const members = () => getStore({ name: 'lozey-members', consistency: 'strong' });
export const promos = () => getStore({ name: 'lozey-promos', consistency: 'strong' });
export const pics = () => getStore({ name: 'lozey-pics', consistency: 'strong' });
export const NOTE_TAGS = ['joke', 'slang', 'feedback', 'pic', 'other'];

// ---------- rules the team can change in Admin > Settings ----------
// Pilot pricing overrides legacy reward settings without clearing earned balances.
const pausedRewards = { freeEvery: 0, share: 0, feedback: 0 };
export const RULES0 = { guest: PRICE, member: 39, ...pausedRewards };
export async function rules() {
  const r = (await settings().get('rules', { type: 'json' }).catch(() => null)) || {};
  return { ...RULES0, ...r, ...pausedRewards };
}
export async function setRules(b) {
  const cur = await rules(), n = (v, lo, hi, d) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x >= lo && x <= hi ? x : d; };
  const next = { guest: n(b.guest, 1, 999, cur.guest), member: n(b.member, 0, 999, cur.member),
    ...pausedRewards };
  await settings().setJSON('rules', next);
  return next;
}

// ---------- team roles ----------
// owner sees everything. strategy: overview, credits, settings. finance: orders, approvals, money.
// promos: wall posts, share and feedback rewards, members. LOZEY_ROLES in Cloudflare can change this,
// written like "Visi:strategy,Sus:finance".
const ROLES0 = { Visi: 'strategy', Sus: 'finance', Susmita: 'finance', Phuntsho: 'finance', Deku: 'promos', Yeshi: 'promos' };
export function roleOf(name, fallback = 'finance') {
  if (!name) return null;
  if (name === 'randombhutanese' || name === 'Samdhen') return 'owner'; // Samdhen's own login shows as randombhutanese
  const extra = Object.fromEntries(String(env('LOZEY_ROLES')).split(',').map(x => x.split(':').map(s => s.trim())).filter(x => x[0] && x[1]));
  const key = Object.keys(extra).find(k => k.toLowerCase() === name.toLowerCase());
  const r = key ? extra[key].toLowerCase() : ROLES0[name];
  return ['owner', 'strategy', 'finance', 'promos'].includes(r) ? r : fallback;
}
const AREAS = {
  overview: ['owner', 'strategy', 'finance', 'promos'],
  orders: ['owner', 'finance'],
  money: ['owner', 'strategy', 'finance'],
  credits: ['owner'],
  promos: ['owner', 'promos'],
  settings: ['owner', 'strategy'],
  tools: ['owner'],
  feedback: ['owner', 'strategy'],
};
export const can = (role, area) => !!AREAS[area]?.includes(role);
export const areasFor = role => Object.keys(AREAS).filter(a => can(role, a));

// ---------- members ----------
export const phoneKey = v => {
  const d = String(v || '').replace(/\D/g, '').slice(0, 15);
  if (/^[1-9]\d{7}$/.test(d)) return '975' + d;
  return /^\d{10,15}$/.test(d) ? d : '';
};
const hashPin = (pin, salt) => scryptSync(String(pin), salt, 32).toString('hex');
export function newMember(name, phone, pin) {
  const salt = randomBytes(12).toString('hex');
  return { phone, name, salt, pin: hashPin(pin, salt), credit: 0, paid: 0, free: 0, songs: 0, tokens: [], joined: Date.now(), fails: 0, lockUntil: 0 };
}
export function pinOk(m, pin) {
  const a = Buffer.from(hashPin(pin, m.salt), 'hex'), b = Buffer.from(m.pin, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
export function newToken(m) {
  const t = m.phone + '.' + randomBytes(18).toString('hex');
  m.tokens = [t, ...(m.tokens || [])].slice(0, 5);
  return t;
}
// The member a request belongs to (header x-member: <token>), or null.
export async function memberFrom(req) {
  const t = req.headers.get('x-member') || '';
  const phone = t.split('.')[0];
  if (!/^\d{10,15}$/.test(phone)) return null;
  const m = await members().get(phone, { type: 'json' });
  return m && (m.tokens || []).includes(t) ? m : null;
}
export const memberView = (m, r) => ({
  name: m.name, phone: '+' + m.phone.slice(0, 3) + ' ' + '•'.repeat(Math.max(0, m.phone.length - 5)) + m.phone.slice(-2),
  credit: m.credit, free: m.free, paid: m.paid, songs: m.songs, freeEvery: r.freeEvery,
  toFree: r.freeEvery ? r.freeEvery - (m.paid % r.freeEvery) : null, joined: m.joined,
});

// What the next song costs this person. Uses a free song first, then credit.
export function quote(m, r) {
  if (!m) return { price: r.guest, base: r.guest, credit: 0, free: false, member: false };
  if (m.free > 0) return { price: 0, base: r.member, credit: 0, free: true, member: true };
  const use = Math.min(m.credit || 0, r.member);
  return { price: r.member - use, base: r.member, credit: use, free: false, member: true };
}
