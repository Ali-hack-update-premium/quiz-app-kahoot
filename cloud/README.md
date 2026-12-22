# Cloud version (Cloudflare Worker + Supabase + GitHub Pages)

The Node version still works as before. This folder is the second way to run the same quiz:

| Part | Where | What it is |
|---|---|---|
| Pages | GitHub Pages (`docs/`) | the same admin and player screens |
| Worker | Cloudflare | one file, `cloud/dist/worker.js` (`npm run build:worker`) |
| Data | Supabase | tables from `cloud/schema.sql`, pictures in the `backgrounds` bucket |

## Setup
1. Supabase: open **SQL Editor**, paste all of `cloud/schema.sql`, press **Run**.
2. Worker: open `cloud/dist/worker.js`, fill the block at the top (`SUPABASE_URL`, `SUPABASE_KEY` = the secret key, `ADMIN_PASSWORD`, `SECRET`, `PAGES_URL`, `WORKER_URL`), upload the file to the Worker.
   Or put the values in `cloud/settings.local.json` (git-ignored) and run `npm run build:worker`.
3. Pages: `npm run build:pages` (uses `PAGES_URL` / `WORKER_URL`), commit `docs/`, then in GitHub: Settings > Pages > Deploy from branch `main`, folder `/docs`.
4. Open `<PAGES_URL>/admin/`, log in with `ADMIN_PASSWORD`.

## Notes
- Phones ask the Worker for news every ~2 s (`POLL_MS`). The free Workers plan allows 100,000 requests a day: 150 players for 30 minutes need about 130,000, so use the Paid plan for big rooms (or raise `POLL_MS`).
- The PDF is made in the player's browser.
- The keys are written openly in the Worker file by design. Never commit `cloud/settings.local.json` or `cloud/dist/`.
- Tests: `npm test` (includes the Worker in workerd and the Pages site in Chrome).
