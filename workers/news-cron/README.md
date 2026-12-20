# qp1ng-news-cron

One Cloudflare Cron Trigger for Q-Globe, `*/15 * * * *`. The Worker stays private (no workers.dev, preview URL or HTTP route). It dispatches existing GitHub Actions workflows; it never downloads, processes or signs the datasets.

| Job | UTC slot | Workflow |
| --- | --- | --- |
| News | every 15 minutes | news.yml |
| FIRMS + Tor | every hour at :00 | data-engine.yml, rapid |
| OONI | every day at 02:30 | data-engine.yml, daily |
| IOM + UCDP | Monday at 04:45 | data-engine.yml, humanitarian |

Use the event's scheduledTime, not wall-clock execution time. Over one week: 672 Worker invocations, 672 news dispatches, 168 rapid, 7 daily, 1 humanitarian. At most two POSTs per invocation. Both HTTP 200 and 204 acknowledge dispatch, not completion. Each job is attempted independently; ambiguous POST failures are not retried automatically.

## Cloudflare Free quota (10072)

The five Cron Trigger limit applies to the whole account. Do not add a trigger per group. Reuse the existing news Worker slot. If all five slots belong to other services, inspect their schedules and consolidate only after reviewing their purpose. Do not delete the license/mail/feedback Workers. No active routes is expected for a scheduled-only Worker.

Wrangler replaces a Worker's trigger set with the configured array. If the correct trigger already exists but the deployment's schedule update is refused, deploy using a temporary local config **without the triggers property** to preserve the existing trigger; verify it in the dashboard first. Do not remove the last trigger blindly or use an empty array.

## Deploy and verify

1. Merge the reviewed code after the cron-check workflow passes.
2. From the repository root, `node --test tests/news/cron.test.mjs`.
3. `npx wrangler deploy --config workers/news-cron/wrangler.jsonc`.
4. Keep the existing repository-scoped secret GITHUB_DISPATCH_TOKEN (Actions read/write). Do not reissue or expose it unless it is missing or expired.
5. In Cloudflare, confirm exactly one trigger, no public route, and successful scheduled executions. In GitHub Actions, confirm News and Data Engine workflow_dispatch runs, correct groups, and successful publication on data-live. Check signed receipt expiry, not just HTTP dispatch success.

GitHub's original schedules remain as a fallback during rollout. They can cause additional refreshes; deduplication/freshness-aware fallback and snapshot retention are separate tasks. Do not disable fallback until Cloudflare execution is observed. No signing key changes.

## Signing the headlines (once)

The workflow signs `news.json` when the `NEWS_SIGNING_KEY` secret is set (`scripts/sign_news.mjs`). The key is the
news role's own: it is not the AI catalog key.

1. The key was created with Q-P1NG's tool, outside any repository: `%USERPROFILE%\.qp1ng-keys\news-2.json`.
   - Key id: `1dca7a8d71eedae4ceb35ed5c7015a79a62057b8dd1a88094e1e758d958ce67a`
   - Public key: `0a4aa52fbeb0554f491fe428503d687233b34000f20f681d8bce9936227e9779`

   news-1 (key id 3804659c…a7f66) was deleted on 2026-11-30 unused: its private key had been pasted into a chat. A
   key file is only ever read by a program (set_actions_secret.py below), never copied by hand anywhere.

   A new one, if it is ever needed: `python tools/catalog/catalog_trust.py keygen --out %USERPROFILE%\.qp1ng-keys\news-3.json`.
2. Store it as the repository's `NEWS_SIGNING_KEY` secret with `scripts/set_actions_secret.py`. It reads the file,
   seals it with the repository's public key and sends it through the API. The token, typed at its hidden prompt, is
   a fine-grained one for this repository with "Secrets: Read and write" only, deleted afterwards:

   ```
   python scripts\set_actions_secret.py --repo zonkeynet/Q-Radio-Geo --name NEWS_SIGNING_KEY --file %USERPROFILE%\.qp1ng-keys\news-2.json
   ```
3. Give the public key and the key id above to Q-P1NG's trust root (the news role), so that the app checks the
   signature.

## Test

`node --test tests/news/cron.test.mjs` from the repository root.
