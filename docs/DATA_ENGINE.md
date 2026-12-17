# Q-Globe Data Engine

Phase 1 at `870dce6` generates candidates without publishing them. Phase 2 adds an independently signed data channel and a reader, initially disabled until its first publication is verified. Frozen radio/TV catalogs and SQLite remain unchanged. The updated UI recognizes NOAA-21 (`J2`). A new app shell has its own rebuilt service-worker manifest; the historical full-release manifest is not rewritten to disguise a new shell as the frozen release.

## Run locally (Node 22)
```sh
node --test scripts/test_dynamic_datasets.mjs
node scripts/build_osint.mjs --only fires,tor,internet --baseline data --out out/osint --report out/osint/report.json
```
Never point --out at the published baseline. Each successful dataset gets its own hash and report; any failed dataset makes the command nonzero while other datasets can finish.

## GitHub Actions
Same-repository PRs test FIRMS, Onionoo and OONI as separate jobs after deterministic fixtures pass. Scheduled events run only on the default branch. Candidate jobs have read-only contents permission and no secrets. A separate publisher is allowed only on trusted `main` schedule/manual runs when repository variable `DATA_UPDATES_ENABLED=true`. Its signing step alone receives `DATA_SIGNING_KEY`; its write permission is confined to that job. PRs cannot publish.

| Group | UTC schedule | Datasets |
| --- | --- | --- |
| Rapid | minute 17 every 3 hours | fires, tor |
| Daily | 02:43 | internet |
| Humanitarian | Monday 04:29 | migration, conflict |
| Geography | manual only | embassies, wifi |

All schedules are intended checks, not guarantees of data availability. GitHub may delay scheduled events. The roadmap JSON also lists future, not yet automated, catalogues. Heavy OSM jobs require separate review. Security and surveillance catalogues are not scheduled in this phase.

Each job saves an artifact with a validated candidate and report, or a failure report. It checks the six frozen media catalog/database files before/after generation. Candidate artifacts expire after seven days. With publication disabled, success and failure both leave published data unchanged. Once enabled, the publisher independently rechecks each successful artifact against its report and previous signed snapshot, then publishes an atomic commit on `data-live`. A failed dataset retains its previous receipt; other successful datasets can publish.

## Signed channel and reader

`js/data-channel.mjs` contains the release-controlled public trust anchor and fixed HTTPS base. It never contains private keys. Dataset DSSE payload type `application/vnd.qp1ng.globe-dataset+json` is distinct from news and AI catalogs. Every canonical statement binds dataset, generation/version in milliseconds, bounded expiry, immutable target name, exact length and SHA-256. Ed25519 signs the DSSE pre-authentication encoding. Targets are `v1/objects/<dataset>-<sha256>.json`; latest receipts are `v1/<dataset>.sig.json`. An envelope cannot nominate its own key or URL.

The reader checks signature, role, time, size, hash and generation before exposing JSON. It rejects lower versions and different content at the same version. Downloads have per-dataset size limits, stall timeouts, cancellation and bounded retries. An expired remote snapshot is rejected, including one that expires in transit. An already verified local copy can remain visible after expiry with an explicit stale label.

On the website, one IndexedDB transaction commits bytes, receipt and anti-rollback watermark. The payload budget is 64 MiB; eviction preserves watermarks. Quota/storage failures retain a verified session copy and say it is session-only. Cached data opens immediately, followed by background revalidation while its layer is visible. Radio/TV startup defers the verifier and database modules. Only the active visible layer revalidates periodically (15 minutes); it never polls the original providers from the browser.

Android `?app=1` uses memory only: a web deployment must not override the host's opt-in policy for saving layer history. Native durable synchronization, retention controls and cross-session rollback state remain a separate Android integration gate. WebCrypto support and the real Tor route must be tested on supported WebView versions before reader activation for app users. Unsupported crypto keeps the packaged snapshot.

Humanitarian CSV parsing is strict. Invalid IOM counts are excluded and counted in `source_reports`, never silently converted from negative values to zero. A count-rejection rate above 1% blocks that dataset. Coordinates/dates without a usable map location are reported separately. Both IOM and UCDP retain raw source checksums. These are quality gates, not guarantees that upstream records are complete or accurate.

## Production activation

1. Generate a dedicated key outside Git with `node scripts/keygen_data.mjs --out <private-path>` (exclusive create), or inspect an existing data-role key with `--inspect`. Keep its private JSON in a user-only directory and secure backup. Never reuse news, catalog or root keys. Commit only the resulting public anchor.
2. Set repository secret `DATA_SIGNING_KEY` from that private file. The existing `scripts/set_actions_secret.py --repo zonkeynet/Q-Radio-Geo --name DATA_SIGNING_KEY --file <private-path>` seals it for GitHub; its token is entered at a hidden prompt in the operator's terminal. Do not send private keys or tokens through chat, commits or logs.
3. Merge only after candidate CI and browser regressions pass. Leave reader `enabled:false`. Set repository variable `DATA_UPDATES_ENABLED=true`, then run the workflow on `main` for rapid, daily and humanitarian groups. The publisher can bootstrap `data-live` without activating readers. It does not publish unsigned data if setup is absent or wrong.
4. Verify the served receipts and exact target bytes using the installed public anchor; exercise offline, tampered, expired, concurrent and rollback cases. Observe an actual scheduled run separately from manual/provider tests. Check Pages/IPFS module hashes and supported Android WebViews/Tor. Enable the reader in a separately tested app-shell release after these checks.
5. To pause publication, turn the repository variable off. To stop reader traffic, ship `enabled:false`. Existing signed snapshots do not become fresh again when a refresh fails. For key rotation, distribute old and new public anchors before signing with the new key; remove the old anchor only after reader migration and cache revalidation.

The initial Git distribution branch is a rollout channel, not an unlimited archive: immutable objects and Git history accumulate. Before broad rollout, set storage/retention budgets and move high-volume immutable payloads to a controlled object store/CDN if measurements require it. A storage change requires a reviewed base URL, privacy/Tor checks and signed-target compatibility; it cannot be selected by downloaded metadata.

## Remaining release gates
1. Validate real providers continuously, including schema changes, observation time, coverage and source diagnostics. Local real-source tests do not prove the scheduler has fired.
2. Complete secret configuration, first signed publication and actual scheduled-run verification. See the production activation sequence above.
3. Test supported Android/Tor and offline behavior, then activate the reader with matching UI/manifest. Do not silently substitute newer unverified files into an existing frozen publication.
4. Add daily media, SDR, webcam and navigation checks only after individual quality/rights checks. Add modular SQLite exports after checking actual consumers. No new VPS service is needed for phase 1.

Thresholds in the validators are conservative review gates, not guarantees that every record is correct or current. A failed gate must be diagnosed rather than bypassed by reporting success.

## Follow-up, 2026-12-17

Actual scheduled rapid runs [49904613918](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/49904613918) and [49953710904](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/49953710904) succeeded for fires/Tor on phase-1 commit `870dce6`. Signed publication and the other schedule groups still require their own verification. Cron configuration does not provide a fixed execution-time guarantee.

The candidate pipeline also exports independent SQLite modules after JSON/report validation. Their archive/database hashes, integrity, bounds and spatial query contract are described in [DATA_MODULES.md](DATA_MODULES.md). They remain unsigned candidate artifacts; the JSON publisher, existing database and app downloads are unchanged. Production module signatures and native consumption are separate release gates.
