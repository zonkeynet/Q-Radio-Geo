# Q-Globe web publication and rollback

This publication promotes the frozen media candidate from PR #2 to `main` and the existing web/IPFS destinations. The user authorized the web release while keeping physical-phone tests deferred. Native Android/Tor integration is **not qualified by this publication**. Production Android origin/TLS policy is unchanged.

## Candidate

The nine generated release files remain identical to the tested artifact recorded in `scripts/media-release.json`: 57,925 stations, 6,385 places, 234 countries/territories and 54 TV channels. No catalog, SQLite database or service-worker asset is regenerated for deployment. The validation workflow runs its committed-snapshot checks separately from explicit manual media refresh.

## Previous production and rollback point

- Previous production Git commit: `e06740cee3ac8d7ce708925216333ab39346cd80`.
- Pages serves branch `main`, root `/`, at `https://globe.qp1ng.com/`, with HTTPS enforced.
- Previous public DNSLink CID: `bafybeidvmmpchkb6noyjhqzr3wofzp5bux5pl6xincwlhe73dwg37ouhum`.
- The previous CID's `data/summary.json` and `sw-manifest.json` were fetched successfully and matched production byte hashes before release.
- Previous summary SHA-256: `581d5fefcbd8e9bfda9f8cf28c2dbd6700cb0bec184c7bc07763390e839f3f19` (38,830 radio stations).
- Previous service-worker manifest SHA-256: `4046c178be9893da694ae47119bc8677a6b1ff21540807b012ef9671f20d6aa2`.

## Mirror safeguards

The Filebase upload must pin the new CAR root before DNSLink changes. Cloudflare response success and a fresh read of the TXT record must confirm the new CID before older versions can be considered for deletion. The current key and every distinct previous live DNSLink CID retain a pin. Unknown pinning states remain preserved; missing previous pins refuse cleanup. An initial publish or rerun with the same live CID keeps existing versions.

Cleanup is limited to keys matching `globe-<12 lowercase hex characters>.car`. It cannot target other objects in the shared bucket. `scripts/test_ipfs_versions.py` simulates the version plan without credentials, network access or deletion. Other repository keys and signing/Cloudflare/Filebase secrets are never exported into the site.

## Release checks

1. Require the exact final candidate's validation-only workflow to pass.
2. Merge the reviewed candidate with its expected head SHA; preserve the immutable Git parent used for rollback.
3. Verify Pages build/deployment success on the resulting `main` commit.
4. Verify the live nine-file hashes, summary counts, service-worker manifest/hash and Chromium smoke against production.
5. Verify the IPFS workflow pinned the expected new root, updated/read back DNSLink and retained the previous live pin. Verify public DNSLink convergence and the same release bytes through the new CID.

If production verification fails, stop further publication attempts and restore the previous site tree through a new commit on `main`, while retaining the corrected IPFS rollback workflow and its `scripts/ipfs_versions.py` planner/test. Do not force-push history and do not revert the deployment safeguard itself. A precomputed rollback tree can be based on the previous production commit with only that workflow and the two planner/test scripts preserved from this release; workflow files and scripts are excluded from the CAR, so that tree restores the previous site's bytes. Confirm Pages and DNSLink after rollback and keep the failed release's pin for diagnosis until reviewed.

The existing service-worker update policy keeps open tabs on their current consistent snapshot until the update activates normally. A successful web release does not replace the deferred physical Android/Tor acceptance tests.
