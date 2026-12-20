// Every Monday 9 AM Thimphu time: tell the Telegram group what feedback waits for Samdhen and Visi.
import { collect, PRIO } from '../lib/feedback.mjs';
import { alertTeam } from '../lib/shared.mjs';

export default async () => {
  const all = await collect();
  const waiting = all.filter(i => i.state === 'waiting'), ok = all.filter(i => i.state === 'approved');
  if (!waiting.length && !ok.length) return;
  const n = p => waiting.filter(i => i.prio === p).length;
  const top = waiting.slice(0, 3).map(i => `• ${PRIO[i.prio]}: ${i.text.slice(0, 70)}${i.text.length > 70 ? '…' : ''} (${i.src})`).join('\n');
  const lines = [`Lozey feedback this week: ${waiting.length} waiting (${n(1)} fix now, ${n(2)} soon, ${n(3)} later).`];
  if (top) lines.push(top);
  if (ok.length) lines.push(`${ok.length} approved by Samdhen and Visi, ready to build.`);
  lines.push('Samdhen and Visi: say yes or not now in Lozey Admin > Feedback.');
  await alertTeam(lines.join('\n'));
};
export const config = { schedule: '0 3 * * 1' };
