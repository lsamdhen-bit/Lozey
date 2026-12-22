# Lozey

AI roast songs for Bhutanese friends, by randombhutanese.

[Open Lozey](https://lozey.samdhen.workers.dev/) · [Team](https://lozey.samdhen.workers.dev/#admin) · [Failed orders and refunds](docs/refunds.md)

## Production

Use the existing Cloudflare Worker `lozey` for new orders, member accounts, approvals, refunds, Telegram and music generation. Workers Builds deploys `main` from this repo. There is one D1 binding, `DB`, for the database `lozey`. Keep that database, the Worker name, account, dashboard variables and secrets in place when deploying.

- `lozey-worker.mjs` serves `public/` and dispatches live API requests through `src/worker.js` to `server/functions/`. Worker preview URLs serve the interface with checkout disabled and no access to the production API.
- `wrangler.jsonc` retains the Monday 9 am Bhutan feedback digest and the conditional once-a-minute local generation fallback. The runner version endpoint still advertises runner protocol 1 and backup protocol 2.
- Manage individual team passwords, generation credentials and the Telegram bot token in the existing Worker's Settings. Only a live Team visit or order can register the bot callback. Verify the webhook destination after a release without approving a real payment.
- Keep links and the Telegram callback on the direct Worker URL during registrar forwarding. Browser order history, edit keys and sign-ins belong to the browser origin. Do not forward credentials, screenshots or arbitrary query strings across hosts.

## Earlier sites

Netlify builds stay paused. The Pages function in this version only supports public order lookups and audio for old links. Old deployments keep their previous code until separately updated. Never assume a GitHub merge changed a frozen site.

1. Preserve backups from Netlify, Pages and the current D1 database. Compare exact order codes, member and credit records, payment proofs, private ownership fields and refund records. The historical Netlify count of seven orders and six recordings is a starting point.
2. Open **Team → Settings → Check order history** as owner. Scan D1 and compare batches of legacy codes. The check reads file structure and record links. It cannot verify original deposits, download integrity, audio playback or missing IDs absent from both lists.
3. The optional Pages recovery action only copies finished public cards and their recordings into unoccupied slots. Imported cards stay outside confirmed revenue and refund eligibility. Never reconstruct a bank approval or refund from public song data.
4. Verify playback, downloads, sticker ownership, membership, old links and in-flight orders from the original sites. Preserve read access until discrepancies are resolved. Keep the old endpoints available for historical links even after retiring checkout.

## Domain

`lozey.urna.works` currently uses registrar forwarding. A direct custom domain requires the correct active Cloudflare zone and a plan for the existing DNS records. Treat that as a separate cutover. Keep nameservers and the other URNA services intact. Check the browser origin rules and Telegram callback before any switch to avoid redirect loops or lost local history.

## Offline tests

Use Node 24 from the repository root.

```sh
node tests/lozey-origin.mjs
node tests/lozey-refunds.mjs
node tests/lozey-cost.mjs
```

Tests use fixtures. They do not call a live bank, Telegram, D1 or a music provider.
