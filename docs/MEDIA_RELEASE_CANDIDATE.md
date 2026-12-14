# Frozen media release candidate

The media snapshot staged at `796920850e59e5381b7288f1e87418c6851dd9be` is the candidate under review in PR #2. Further validation commits may change workflow, test and documentation files while preserving every generated release byte. They do not publish the website or IPFS mirror.

## Snapshot and provenance

| Item | Frozen value |
| --- | ---: |
| Radio stations | 57,925 |
| Places | 6,385 |
| Countries and territories | 234 |
| TV channels | 54 |
| Initial default-view transfer | 1.18 MB gzip |
| Deferred stations transfer | 2,332,129 bytes gzip |
| Published database archive | 34,338,518 bytes |

The successful source validation was [run 49196247550](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/49196247550), at source commit `69d3af092f154b296516a04574702a45c1627619`. Its `qglobe-tested-release` artifact ID is `16711305039`, archive SHA-256 `fb92a9f4ebd2949eeb7366cfff5be3538d478f168e53d6dfe35c91e99b99a78f`. [Run 49198146351](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/49198146351) staged that artifact.

`scripts/media-release.json` records those references and the exact SHA-256 and size of the nine allowlisted release files. The archive was downloaded again and verified before deriving this manifest; all nine committed files matched the extracted bytes. This is a reviewable integrity manifest, not an independent publisher signature.

## Verify without refreshing

Run from the repository root with Python 3.11+ and Node.js 22:

```sh
python3 scripts/test_media_release.py
python3 scripts/verify_media_release.py
node --test scripts/test_stations.mjs scripts/test_directory.mjs scripts/test_reconcile_radio.mjs scripts/test_sw.mjs scripts/test_size_budget.mjs scripts/test_native_app.mjs tests/news/place.test.mjs tests/news/sign.test.mjs
```

The verifier checks the fixed file allowlist, hashes, byte sizes, catalog generations, counts, unique IDs, place relationships and aliases. It decompresses the database into a bounded temporary directory, opens SQLite read-only, checks integrity, and compares all radio station and place records against JSON, including stream URLs and source attribution. It closes the connection before deleting its own temporary directory. It does not generate catalogs or write an extracted database into the checkout.

For browser verification, install the pinned runner outside the checkout and set `CODEX_PRIMARY_RUNTIME_NODE_MODULES` to its installation prefix:

```sh
npm install --prefix /tmp/qglobe-browser --no-save --ignore-scripts --no-audit --no-fund playwright@1.58.2
/tmp/qglobe-browser/node_modules/.bin/playwright install chromium
CODEX_PRIMARY_RUNTIME_NODE_MODULES=/tmp/qglobe-browser node scripts/test_sw_browser.mjs
CODEX_PRIMARY_RUNTIME_NODE_MODULES=/tmp/qglobe-browser node scripts/test_smoke_browser.mjs
python3 scripts/verify_media_release.py
git diff --exit-code
```

The service-worker lifecycle test builds synthetic worker versions only in temporary site copies. The smoke test exercises site, app and mirror modes, with third-party requests blocked and no stream playback. These are browser tests, not physical Android or Tor tests.

On a Windows headless driver that reclaims the WebGL context, set `QGLOBE_SOFTWARE_WEBGL=1` for the smoke test. This explicitly selects SwiftShader for the isolated browser process; it does not alter website code, origin policy or assertions. A normal-renderer attempt on this host was interrupted after context loss; its log is retained separately from the software-renderer result. The machine-readable local verification receipt is `reports/media-release-verification-2026-12-14.json`.

The software-renderer test reached its final `PASS smoke` marker with no failed steps. Its private Python console wrapper then failed to print a Unicode character; the receipt records the completed log evidence and leaves the child exit-code field unset rather than inventing a separately captured exit status.

## Workflow behavior

Pull requests run **Verify frozen media candidate**. This job verifies the committed snapshot, runs unit/browser regressions and verifies unchanged release bytes again. It cannot run a refresh job. Its uploaded artifact contains verification evidence only.

Manual **Run workflow** defaults to `mode=verify`. Creating another candidate requires explicitly selecting `mode=refresh`. Only that job probes RSS/TV/radio, reconciles and regenerates media catalogs, SQLite and service-worker output, and saves candidate artifacts. It does not stage, merge or publish them. The obsolete automatic fallback to an earlier radio artifact has been removed. Permissions remain `contents: read`; actions are pinned by commit.

A future refreshed snapshot needs its own successful source validation, artifact digest and reviewed manifest update. Do not edit checksums merely to suppress a validation failure. Do not regenerate this snapshot just to repeat browser tests.

## Remaining release gates

- Review GitHub checks for the new validation commit. The earlier bot-triggered run [49198254309](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/49198254309) is `action_required` with no jobs; it is neither a passing test nor an observed test regression. Use the new validation-only workflow rather than rerunning that earlier refresh workflow. Local passes do not resolve a GitHub approval/account gate.
- Validate the candidate in the native Android application, including search, Radio Mitology after consent, cache/version coherence and Tor route revocation without direct fallback. Existing tests in `Q-P1NG/app/src/androidTest/java/com/qp1ng/android/qglobe/` use the production origin `https://globe.qp1ng.com`. Running them unchanged before publication would test production, not prove this candidate.
- Prepare an isolated candidate fixture or controlled preview in the Android test environment before that native validation. Keep fixture/WebView contract checks distinct from a real Tor network test. Preserve the production origin allowlist and normal TLS verification. This PR adds no Android override and performs no phone operation.
- Keep the PR in draft until the remaining gates are reviewed. Merge, production web/IPFS publication, live-version verification and rollback review require a separate release decision.

The earlier successful RSS/TV/radio probes are observations at the source-run time. They do not establish continuous stream availability.
