# Lozey

AI roast songs for Bhutanese friends. An app by randombhutanese.

Runs on a **Cloudflare Worker** (free plan) since Dec 20, 2026:

- `public/` is the site (static assets). `src/worker.js` is the Worker.
- `/api/...` goes through `functions/api/[[path]].js` to a handler in `server/functions/`.
- Storage is a Cloudflare D1 database bound as `DB` (one table, made on first use). Songs are split into chunks.
- `wrangler.jsonc` holds the setup. Workers Builds deploys every push to main; Wrangler makes the D1 database on the first deploy.
- Mondays 9 AM Thimphu: the feedback list goes to the Telegram group (Worker cron).

## Cloudflare setup (once)

1. The `lozey` Worker > Settings > Variables and Secrets: add as **Secret** `ADMIN_PASSWORD`, `ADMIN_PASSWORD_VISI` (and the other team ones), `GEMINI_API_KEY`, `DEEPINFRA_API_KEY`, `TELEGRAM_BOT_TOKEN`.
2. Wait for the next build (or Deployments > Retry). Open lozey.<your-subdomain>.workers.dev and log in to Team login once (this moves the Telegram buttons over).

Keys only ever go in Cloudflare, never in this repo.
