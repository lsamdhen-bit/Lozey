// Telegram buttons: when someone in the Lozey Telegram group taps Paid or Not paid under an order alert,
// Telegram calls this. It checks the secret, that the tap came from the Lozey group, then approves or
// rejects the order the same way Admin does, and notes who tapped.
import { env, telegramChat, tgSecret, settings } from '../lib/shared.mjs';
import admin from './admin.mjs'; // called in-process: a Cloudflare function can't fetch its own address

const ok = () => new Response('ok');

export default async (req) => {
  if (req.method !== 'POST') return ok();
  const token = env('TELEGRAM_BOT_TOKEN');
  if (!token || req.headers.get('x-telegram-bot-api-secret-token') !== tgSecret()) return new Response('no', { status: 401 });
  const u = await req.json().catch(() => null);
  const q = u?.callback_query;
  const base = `https://api.telegram.org/bot${token}`;
  const call = (m, body) => fetch(`${base}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (!q) {
    // The bot was added to a group, or someone sent /start there: remember the group so Admin's
    // "Connect Telegram group" can pick it. Connecting still needs Admin, so a stranger can't take the alerts.
    const msg = u?.message, mem = u?.my_chat_member;
    const c = (msg || mem || {}).chat;
    if (!c || (c.type !== 'group' && c.type !== 'supergroup')) return ok();
    const left = mem && ['left', 'kicked'].includes(mem.new_chat_member?.status);
    if (left) return ok();
    await settings().setJSON('telegram-seen', { id: String(c.id), title: c.title || 'your group', type: c.type, at: Date.now() }).catch(() => {});
    if (msg && /^\/start(@\w+)?(\s|$)/i.test(msg.text || '')) {
      const on = String(c.id) === String(await telegramChat());
      await call('sendMessage', { chat_id: c.id, text: on
        ? 'Lozey is connected here. New orders show up in this group with Paid and Not paid buttons.'
        : 'Lozey can see this group. To send order alerts here, open Lozey Admin and tap Connect Telegram group.' });
    }
    return ok();
  }
  const answer = text => call('answerCallbackQuery', { callback_query_id: q.id, text: text.slice(0, 190) });

  const chat = String(q.message?.chat?.id || '');
  if (!chat || chat !== String(await telegramChat())) { await answer('This only works in the Lozey team group.'); return ok(); }
  const m = /^(ok|no):(LZ[A-Z0-9]{4})$/.exec(q.data || '');
  if (!m) { await answer('Unknown button.'); return ok(); }
  const [, act, id] = m;
  const who = [q.from?.first_name, q.from?.last_name].filter(Boolean).join(' ') || q.from?.username || 'Someone';
  const owner = env('ADMIN_PASSWORD');
  if (!owner) { await answer('Lozey has no ADMIN_PASSWORD set yet.'); return ok(); }

  const r = await admin(new Request(new URL('/api/admin', req.url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-pass': owner, 'x-tg-by': encodeURIComponent(who.slice(0, 40)) },
    body: JSON.stringify({ action: act === 'ok' ? 'approve' : 'reject', id }),
  })).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};

  let line;
  if (r?.ok) line = act === 'ok'
    ? (d.status === 'failed' ? `\u2713 Paid, checked by ${who}. The song maker hit a problem: review the order in Lozey Admin. Do not charge again.` : `\u2713 Paid, checked by ${who}. Making the song now.`)
    : `\u2717 Not paid, marked by ${who}.`;
  else if (r?.status === 409) line = `Already handled: ${String(d.error || '').replace(/^can't \w+ an order that is /, 'it is ')}.`;
  else { await answer('That did not work. Open Lozey Admin instead.'); return ok(); }

  await answer(line);
  const photo = !!q.message.photo, old = q.message.caption || q.message.text || '';
  await call(photo ? 'editMessageCaption' : 'editMessageText', {
    chat_id: q.message.chat.id, message_id: q.message.message_id,
    [photo ? 'caption' : 'text']: (old + '\n\n' + line).slice(0, photo ? 1024 : 4000),
    reply_markup: { inline_keyboard: [] },
  });
  return ok();
};

export const config = { path: '/api/telegram' };
