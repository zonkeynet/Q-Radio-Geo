# Data channel qualification — 2026-12-16

Base: `870dce6eb0fd1f128c8afd2da65d20f7c1932e5e`. Work was isolated from the main checkout and its published datasets. Q-Feed and Android source files were not edited.

The verified change adds a separate DSSE/Ed25519 data role, artifact revalidation against the previous signed snapshot, a gated atomic publisher on `data-live`, and a reader for fires, Tor, internet interference, migration and conflict. The production public anchor is installed, but reader activation is **false**. The private key was created outside Git at the operator's private key directory; its contents were never logged or committed. Repository secret configuration remains an operator step because the connected GitHub tool does not support secrets APIs.

## Local checks

- 120 JavaScript tests passed: trust, tamper, time, expiry in transit, rollback/equivocation, bounds, cancellation, quota fallback, cache eviction, artifact staging, private key setup, network, app bridge, directory, stations, webcams, service worker and news regressions.
- 12 Python release-verifier tests passed. The full historical nine-file verifier remains strict by default. Its explicit `--catalog-only` mode verifies the six unchanged radio/TV/SQLite files while the current shell is checked separately.
- Chromium 145.0.7632.6 / Playwright 1.58.2 verified real Ed25519 WebCrypto, IndexedDB transactions across independent connections, rejection of concurrent rollback, reload and expired offline retention.
- Eight service-worker browser checks passed, including upgrade consistency across two tabs, altered/uncached bytes, offline startup and kill switch.
- Full smoke browser regression passed for site, app and IPFS mirror paths: every layer/card, app contract, English/Italian, small screens and layout checks. Software WebGL was used on this PC. Third-party traffic was blocked in those UI tests.
- Current preload/service-worker manifests passed. Default start: 51 requests / about 1.19 MB gzip; webcams: 49 / about 1.87 MB. Only the webcam request-count allowance increased by one; byte budgets did not increase. The signature/cache reader is deferred until a dataset layer opens.
- The six frozen catalog/database checks passed, including SQLite integrity and JSON/database record equivalence: 57,925 stations, 6,385 places, 234 countries and 54 TV channels. The 98,471,936-byte inflated database was read in a temporary directory, never regenerated.

## Real provider checks

The following locally acquired candidates passed signing and reader verification with an **ephemeral test key**. None was published as production data. See the accompanying JSON receipt for exact hashes, sizes and times.

| Dataset | Records | Notes |
| --- | ---: | --- |
| FIRMS NOAA-20/21 | 95,429 | Two satellite sources, observation windows and raw source diagnostics |
| Onionoo | 10,093 | Public running relays; no bridges |
| OONI | 174 countries | All seven required aggregation tests |
| IOM | 22,981 | Of 22,993 source rows, two lacked usable map location/date and ten had invalid negative counters |
| UCDP | 74,863 | GED and candidate sources; strict CSV, dates/counts and raw source hashes |

The earlier IOM parser changed negative values into zero. The revised parser rejects those records, reports their count and blocks the whole candidate if count rejections exceed 1% of eligible rows. This corrects source handling without inventing zero casualties/survivors. Exclusion is visible in provenance; it does not assert upstream completeness.

## Production and remaining gates

The existing Actions candidate PR run `49691455978` succeeded on the phase-1 branch. The Data Engine workflow is active on main, but the inspected schedule runs did **not** contain a Data Engine scheduled cycle. A successful scheduled news run is not evidence that the Data Engine schedule fired. This remains unverified.

No production data was replaced, no reader was activated, and no new modular SQLite database, admin dashboard or native synchronization was claimed. Complete the activation sequence in [DATA_ENGINE.md](DATA_ENGINE.md) before calling phase 2 operational. Actual Android WebView/Tor execution, cross-session native anti-rollback and opt-in durable storage still need device tests. App mode deliberately uses memory only in this change.

Next work in order:

1. Configure the dedicated repository secret, pass this branch's CI, bootstrap signed rapid/daily/humanitarian publications and verify served bytes with the installed anchor. Observe an actual scheduled Data Engine run and check failure alerts.
2. Verify Android/Tor and browser cache/privacy behavior on supported devices, then activate the reader in a separately qualified release. Do not equate generation time with the latest real-world event.
3. Design modular SQLite exports around real web/Android consumers: per-layer schemas, stable IDs, indexes, transactional import, bounded decompression and signed metadata that explicitly identifies format/schema. Benchmark before replacing the current static database.
4. Add a read-only status dashboard using verified receipts/reports, with source observation time, generation, expiry, records, last success/failure and published version. Administrative mutation needs separate authentication; never expose signing material to the dashboard.
5. Add each remaining catalog only after source, rights, quality and cost checks. Geography remains manual. Define immutable-object retention and distribution capacity before a high-volume rollout; Git history is not unlimited storage.

The JSON receipt records local proof hashes. Local tests and a configured cron are not production acceptance or a guarantee of upstream accuracy.
