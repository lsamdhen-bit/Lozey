# Lozey
PRank app to create songs


Mobile web app: a buyer writes a roast brief, gets free lyrics, pays Nu 49 to Samdhen's mBoB QR and
uploads the screenshot. Samdhen checks it in the Admin tab and approves; a song maker sings it and the
buyer gets a link to share.

## Song makers (pick one in Admin; each needs its own key)
- Google Lyria 3.5: about $0.08 a song (~Nu 7.5). Key: GEMINI_API_KEY (Google AI Studio). Preview, price may change.
- ACE-Step 1.5 on DeepInfra: $0.001 a second, ~Nu 5.5 for a one-minute song. Key: DEEPINFRA_API_KEY.
- MiniMax Music 2.6 on fal: $0.15 a song (~Nu 14). Key: FAL_KEY.
Admin has "Make a test song (Pema roast)" to hear each one. Test songs cost the same as real ones and don't count as takings.
Optional SONG_MAKER=lyria|acestep|fal sets the default. Lyria and ACE-Step run in a background function (/api/make).

## Two modes
- **Preview (claude.ai):** everything stays on the phone, songs play a demo beat, Admin has a pretend paid order.
- **Live (on Netlify, *.netlify.app):** orders go to a shared list (Netlify Blobs) that every phone sees,
  Admin needs a password, approving starts a real sung song, and song links work on any phone.

## Files
- `index.html` the whole app.
- `netlify/functions/orders.mjs` `/api/orders`: buyer sends an order with the screenshot; anyone with the code can see the song.
- `netlify/functions/admin.mjs` `/api/admin`: list, approve, reject, retry. Needs the admin password.
- `netlify/functions/make.mjs` `/api/make`: background function that makes Lyria and ACE-Step songs (up to 15 minutes).
- `netlify/functions/audio.mjs` `/api/audio`: plays the finished mp3 (a copy is kept in Blobs, because fal's links may not last).
- `netlify/functions/lyrics.mjs` `/api/lyrics`: optional, Claude writes the lyrics. Without a key the offline writer is used.
- `netlify/lib/shared.mjs` style prompts for each music style, the "too mean" word list, fal calls.
- `mbob-qr.png`: your mBoB QR (account number masked). The live page shows it instead of the sample.

## Settings Samdhen adds himself in Netlify (Site configuration > Environment variables, scope: Functions)
- `ADMIN_PASSWORD` a long password only you know. Without it Admin stays locked.
- At least one song maker key: `GEMINI_API_KEY`, `DEEPINFRA_API_KEY` or `FAL_KEY`. Without any, approving marks an order ready with only the demo beat.
- `ANTHROPIC_API_KEY` optional, for better lyrics.

## Known limits (fine for a small start)
- Order codes are 4 characters, so someone could guess a code and see that song's lyrics. No money or screenshots are shown.
- No rate limit: someone could send fake orders (you'd reject them) or call the lyrics function and use your Anthropic credit. Leave ANTHROPIC_API_KEY out at first if that worries you.
- You check each payment by hand against your mBoB statement.

## Order alerts on Telegram
1. Make a bot with @BotFather and put its token in Netlify as `TELEGRAM_BOT_TOKEN`.
2. Add the bot to your team group and send `/start` there.
3. In Lozey's Admin, tap **Connect Telegram group**. New orders then arrive in the group with the payment screenshot.

## Team logins

Each teammate gets their own password as a Netlify environment variable named `ADMIN_PASSWORD_<NAME>` (for example `ADMIN_PASSWORD_VISI`). They log in through the **Team login** link at the bottom of the page, and Admin shows who approved or rejected each order. Redeploy after adding or changing one.

## Team roles

Each teammate logs in with their own `ADMIN_PASSWORD_<NAME>` and sees only the Admin tabs for their role:

- **Samdhen** (`ADMIN_PASSWORD`): everything.
- **Visi** (strategy): Overview (sales, club numbers, money, song credits) and Settings (prices and rewards).
- **Sus, Phuntsho** (finance): Overview and Orders (check payments, approve, reject, CSV).
- **Deku, Yeshi** (promos): Overview and Promos (share and feedback rewards, Wall posts, members).

Anyone else defaults to finance. To change a role, add `LOZEY_ROLES` in Netlify, like `Visi:strategy,Karma:promos`.

## Lozey Dheytshen (the members group)

Free to join with a phone number and a 4 to 6 digit PIN. Members pay the member price (default Nu 39), get a free song after every 5 paid songs, Nu 5 credit for a share with a screenshot and Nu 10 off for feedback (both checked by promos), and can post songs to the Wall (also checked by promos). All of these numbers can be changed in Admin > Settings. The QR with the amount filled in only exists for Nu 49; other prices show the plain QR and the buyer types the amount.

## Link previews

Shared links show `public/og.png` (the Lozey brand picture), set by the `og:` tags in `public/index.html`. Messenger and WhatsApp keep old previews for a while; adding `?v=2` to a link makes them fetch a fresh one.
