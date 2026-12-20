// What Samdhen and Visi both said yes to, in their own build notes, plus how much feedback is waiting.
// Read-only and public on purpose: it holds only the approvers' short notes, never what members wrote,
// so a scheduled check can read it without a password.
import { collect, PRIO } from '../lib/feedback.mjs';

export default async () => {
  const all = await collect();
  const approved = all.filter(i => i.state === 'approved').map(i => ({ note: i.note, priority: PRIO[i.prio], since: new Date(Math.max(...Object.values(i.yes))).toISOString() }));
  const waiting = all.filter(i => i.state === 'waiting');
  return Response.json({ approved, waiting: { total: waiting.length, fixNow: waiting.filter(i => i.prio === 1).length, soon: waiting.filter(i => i.prio === 2).length, later: waiting.filter(i => i.prio === 3).length }, at: new Date().toISOString() },
    { headers: { 'cache-control': 'no-store' } });
};
export const config = { path: '/api/roadmap' };
