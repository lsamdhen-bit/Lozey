# Lozey

AI roast songs for Bhutanese friends. An app by randombhutanese.

Runs on **Cloudflare Pages** (free plan) since Dec 20, 2026:

- `public/` is the site.
- `functions/api/[[path]].js` sends every `/api/...` request to a handler in `server/functions/`.
- Storage is a Cloudflare D1 database bound as `DB` (one table, made on first use). Songs are split into chunks.

## Cloudflare setup (once)

1. Workers & Pages > Create > Pages > Connect to Git > this repo. Build command: none. Output directory: `public`.
2. Storage & Databases > D1 > Create database `lozey`.
3. The Pages project > Settings > Bindings > Add > D1 database: variable name `DB`, database `lozey`.
4. Settings > Runtime > Compatibility flags: add `nodejs_compat`.
5. Settings > Variables and Secrets: add as **Secret** `ADMIN_PASSWORD`, `ADMIN_PASSWORD_VISI` (and the other team ones), `GEMINI_API_KEY`, `DEEPINFRA_API_KEY`, `TELEGRAM_BOT_TOKEN`.
6. Deployments > Retry deployment. Then open the site, log in to Team login once (this moves the Telegram buttons over).

Keys only ever go in Cloudflare, never in this repo.
