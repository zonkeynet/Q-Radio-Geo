# qp1ng-news-cron

GitHub's own `schedule` ran the news workflow 3 to 8 hours apart in November 2026 instead of every 10 minutes. This
Cloudflare Worker runs on a cron trigger every 15 minutes and asks GitHub to run `.github/workflows/news.yml` through
`workflow_dispatch`, which starts at once (verified 2026-11-30: dispatched at 07:50:25 UTC, the file built at 07:50:37).

Why 15 minutes: the same freshness for headlines that change over hours, a third fewer requests to the 42 publishers
(96 rounds a day). A round takes 13–23 s.

## Nothing piles up

- The `news-data` branch holds one commit with no parent, replaced on every run: the repository does not grow.
- `news.json` is bounded: 48 hours and 900 headlines at most (about 300 KB).
- No artifacts are uploaded. Run logs follow the repository's retention (Settings → Actions → General → Artifact and
  log retention: 7 days is enough for this workflow).
- The Worker keeps nothing: no storage, logs and observability off.
- Overlapping runs cancel each other (`concurrency`), and a run stops after 8 minutes.

- **The build stays on GitHub.** That covers the feeds, the placing tests, the file check and the signature. The
  Worker sends one request and keeps no data, so the Workers free plan is enough.
- **The workflow's own schedule stays as a fallback** in case the Worker stops.

## Set up (once)

1. On GitHub, create a fine-grained personal access token:
   - **Repository access:** only `zonkeynet/Q-Radio-Geo`.
   - **Permissions:** Actions: **Read and write**, nothing else.
   - **Expiry:** one year, written in your calendar.
2. The Worker is deployed (2026-11-30, version fdfae2f9). Redeploy after a change with `npx wrangler deploy` from
   this folder, or with `--config` from any folder that has wrangler installed. Then give it the token:

   ```
   cd C:\Users\zonke\Documents\GitHub\Q-P1NG\tools\license-worker
   npx wrangler secret put GITHUB_DISPATCH_TOKEN --config C:\Users\zonke\Documents\GitHub\Q-Radio-Geo\workers\news-cron\wrangler.jsonc
   ```

   Paste the token at the prompt. It is never written to a file or to the repository. Until it is set, every run stops
   with "GITHUB_DISPATCH_TOKEN is not set" and does nothing else.
3. Check that it works: in the Actions tab, News headlines runs should come every 15 minutes and say "workflow_dispatch".

## Signing the headlines (once)

The workflow signs `news.json` when the `NEWS_SIGNING_KEY` secret is set (`scripts/sign_news.mjs`). The key is the
news role's own: it is not the AI catalog key.

1. The key was created with Q-P1NG's tool, outside any repository: `%USERPROFILE%\.qp1ng-keys\news-1.json`.
   - Key id: `3804659c3146f5b808bc8ab8b1c0202ec8218ed29c252df34ab884c12daa7f66`
   - Public key: `bf07b61bc455e7c6e84ef77893f9af43717cde30b747a4934e0ebd046d738a65`

   A new one, if it is ever needed: `python tools/catalog/catalog_trust.py keygen --out %USERPROFILE%\.qp1ng-keys\news-2.json`.
2. Store it as the repository's `NEWS_SIGNING_KEY` secret:
   - on github.com, open zonkeynet/Q-Radio-Geo → Settings → Secrets and variables → Actions → New repository secret;
   - name: `NEWS_SIGNING_KEY`;
   - value: the file's whole JSON (open it in Notepad, select all, copy).
3. Give the public key and the key id above to Q-P1NG's trust root (the news role), so that the app checks the
   signature.

## Test

`node --test tests/news/cron.test.mjs` from the repository root.
