# qp1ng-news-cron

GitHub's own `schedule` ran the news workflow 3 to 8 hours apart in November 2026 instead of every 10 minutes. This
Cloudflare Worker runs on a cron trigger every 10 minutes and asks GitHub to run `.github/workflows/news.yml` through
`workflow_dispatch`, which starts at once.

- **The build stays on GitHub.** That covers the feeds, the placing tests, the file check and the signature. The
  Worker sends one request and keeps no data, so the Workers free plan is enough.
- **The workflow's own schedule stays as a fallback** in case the Worker stops.

## Set up (once)

1. On GitHub, create a fine-grained personal access token:
   - **Repository access:** only `zonkeynet/Q-Radio-Geo`.
   - **Permissions:** Actions: **Read and write**, nothing else.
   - **Expiry:** one year, written in your calendar.
2. From this folder:

   ```
   npx wrangler deploy
   npx wrangler secret put GITHUB_DISPATCH_TOKEN
   ```

   Paste the token at the prompt. It is never written to a file or to the repository.
3. Check that it works: in the Actions tab, News headlines runs should come every 10 minutes and say "workflow_dispatch".

## Signing the headlines (once)

The workflow signs `news.json` when the `NEWS_SIGNING_KEY` secret is set (`scripts/sign_news.mjs`). The key is the
news role's own: it is not the AI catalog key.

1. Create the key with Q-P1NG's tool, outside any repository:

   ```
   python tools/catalog/catalog_trust.py keygen --out %USERPROFILE%\.qp1ng-keys\news.json
   ```

2. Store it as the repository's `NEWS_SIGNING_KEY` secret, with the file's whole JSON as its value:

   ```
   gh secret set NEWS_SIGNING_KEY --repo zonkeynet/Q-Radio-Geo < %USERPROFILE%\.qp1ng-keys\news.json
   ```

3. Give the public key and the key id it printed to Q-P1NG's trust root (the news role), so that the app checks it.

## Test

`node --test tests/news/cron.test.mjs` from the repository root.
