// Finance records a manual return to the original payer. No bank or provider calls.
import { getStore } from './store.mjs';
import { members } from './club.mjs';
import { json, orders, refundUntil } from './shared.mjs';

const shift = 6 * 3600000;
const localDay = ms => new Date(ms + shift).toISOString().slice(0,10);

// Three weekdays after the decision. This is a reminder, not a bank calendar.
export function targetDay(at) {
  let days = 0;
  while (days < 3) {
    at += 86400000;
    const dow = new Date(at + shift).getUTCDay();
    if (dow !== 0 && dow !== 6) days++;
  }
  return localDay(at);
}

export function eligibleFailure(o) {
  return o.status === 'failed' && !o.hasAudio && !o.test && !o.demo && !o.mocked &&
    !o.imported && !o.refunded && !!o.approvedBy && o.approvedBy !== 'Old site' &&
    Number.isSafeInteger(o.price) && o.price >= 0 &&
    Number.isSafeInteger(o.creditUsed ?? 0) && (o.creditUsed ?? 0) >= 0 &&
    (!(o.creditUsed || o.freeUsed) || !!o.memberId) &&
    (o.freeUsed ? o.price === 0 && !o.creditUsed : o.price > 0 || o.creditUsed > 0);
}

// References stay outside the order JSON, including on every non-Finance read.
export async function financeReferences() {
  const rows = await getStore('lozey-refund-refs').entriesJSON();
  return Object.fromEntries(rows.map(([,v]) => [v.id, v.reference]));
}

const conflict = () => json({error:'Order, account or bank reference changed. Refresh and reconcile before doing anything else. Never pay twice.'},409);
const invalid = error => json({error},400);

export async function resolveFailure(o, b, me, now = Date.now()) {
  if (!eligibleFailure(o) || o.price !== b.amount) return conflict();
  const cash = o.price > 0;
  const prev = o.refund;
  const before = JSON.stringify(o);
  if (b.action === 'refund-open') {
    if (!cash || prev) return conflict();
    if (b.depositChecked !== true) return invalid('Match the code, amount and payer in mBoB first.');
    // The window is for the buyer's request. A request made in time can still be settled later.
    const until = refundUntil(o), late = !!until && now > until;
    if (late && b.askedInTime !== true) return invalid('The refund window for this order closed on '+localDay(until)+'. Continue only if the buyer asked before then.');
    if (o.creditUsed && !await members().get(o.memberId,{type:'json'})) return conflict();
    const refund = {state:'pending', amount:o.price, openedAt:now, openedBy:me, target:targetDay(now), ...(late ? {askedInTime:true} : {})};
    if (!await orders().compareJSON(o.id,before,{...o,refund})) return conflict();
    return json({id:o.id,refund});
  }

  let reference, key, sentOn;
  if (cash) {
    if (b.action !== 'refund-complete' || prev?.state !== 'pending' || prev.amount !== o.price) return conflict();
    if (prev.openedBy !== me) return json({error:'Only the assigned Finance checker can close this refund.'},403);
    reference = typeof b.reference === 'string' ? b.reference.trim() : '';
    key = reference.toUpperCase().replace(/[- /._]/g,'');
    if (b.bankConfirmed !== true || !/^[a-zA-Z0-9][a-zA-Z0-9. /_-]{3,63}$/.test(reference) ||
        key.length < 4 || key === o.id) return invalid('Confirm the outgoing transfer and enter its bank reference, separate from the order code.');
    sentOn = b.sentOn;
    const stamp = Date.parse(String(sentOn)+'T00:00:00Z');
    if (typeof sentOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(sentOn) || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10) !== sentOn ||
        sentOn < localDay(prev.openedAt) || sentOn > localDay(now)) return invalid('Use the actual transfer date in Bhutan, from the decision date through today.');
  } else if (b.action !== 'restore-benefit' || prev || b.restoreConfirmed !== true) {
    return conflict();
  }

  const member = o.memberId ? await members().get(o.memberId,{type:'json'}) : null;
  if ((o.creditUsed || o.freeUsed) && !member) return conflict();
  const refund = {
    ...prev, state:cash ? 'refunded' : 'restored', amount:o.price, sentOn,
    completedAt:now, completedBy:me, credit:o.creditUsed || 0, free:!!o.freeUsed,
    eventId:crypto.randomUUID()
  };
  const next = JSON.stringify({...o,refund});
  const db = globalThis.__LOZEY_DB;
  const adjust = member && (o.counted || refund.credit || refund.free);
  let guard = '';
  const args = [next,now,o.id,before];
  if (cash) {
    guard += " AND NOT EXISTS (SELECT 1 FROM kv WHERE s='lozey-refund-refs' AND k=?)";
    args.push(key);
  }
  if (adjust) {
    guard += " AND EXISTS (SELECT 1 FROM kv WHERE s='lozey-members' AND k=? AND v=?)";
    args.push(o.memberId,JSON.stringify(member));
  }
  // Every dependent write requires this transition's exact order, including its
  // unique event ID. A losing compare-and-swap cannot issue a second credit.
  const winner = "EXISTS (SELECT 1 FROM kv WHERE s='lozey-orders' AND k=? AND v=?)";
  const batch = [db.prepare("UPDATE kv SET v=?,at=? WHERE s='lozey-orders' AND k=? AND v=?"+guard).bind(...args)];
  if (cash) batch.push(db.prepare("INSERT INTO kv(s,k,t,v,at) SELECT 'lozey-refund-refs',?,'j',?,? WHERE "+winner)
    .bind(key,JSON.stringify({id:o.id,reference}),now,o.id,next));
  if (adjust) {
    member.credit = (member.credit || 0) + refund.credit;
    if (refund.free) member.free = (member.free || 0) + 1;
    if (o.counted) {
      member.songs = Math.max(0,(member.songs || 0)-1);
      if (cash) member.paid = Math.max(0,(member.paid || 0)-1);
    }
    batch.push(db.prepare("UPDATE kv SET v=?,at=? WHERE s='lozey-members' AND k=? AND "+winner)
      .bind(JSON.stringify(member),now,o.memberId,o.id,next));
  }
  const [result] = await db.batch(batch);
  if (result.meta.changes !== 1) return conflict();
  return json({id:o.id,refund});
}
