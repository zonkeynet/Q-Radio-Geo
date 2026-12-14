# Q-Globe Data Engine — phase 1 (candidate only)

The initial rollout preserves the published media release byte for byte. It changes builders and CI, not production JSON, SQLite, JavaScript, or the service-worker manifest. The NOAA-21 card label in js/osint.mjs must be promoted together with the new fire snapshot and rebuilt service-worker manifest in a later, separately tested release. The SQLite builder already recognizes J2; the existing compressed database remains unchanged.

## Run locally (Node 22)
```sh
node --test scripts/test_dynamic_datasets.mjs
node scripts/build_osint.mjs --only fires,tor,internet --baseline data --out out/osint --report out/osint/report.json
```
Never point --out at the published baseline. Each successful dataset gets its own hash and report; any failed dataset makes the command nonzero while other datasets can finish.

## GitHub Actions
The initial same-repository PR tests FIRMS, Onionoo and OONI as separate jobs after deterministic fixtures pass. Scheduled events run only after the workflow is on the default branch. The candidate workflow has read-only contents permission, no secrets and no publishing step.

| Group | UTC schedule | Datasets |
| --- | --- | --- |
| Rapid | minute 17 every 3 hours | fires, tor |
| Daily | 02:43 | internet |
| Humanitarian | Monday 04:29 | migration, conflict |
| Geography | manual only | embassies, wifi |

All schedules are intended checks, not guarantees of data availability. GitHub may delay scheduled events. The roadmap JSON also lists future, not yet automated, catalogues. Heavy OSM jobs require separate review. Security and surveillance catalogues are not scheduled in this phase.

Each job saves an artifact with a validated candidate and report, or a failure report. It checks the existing frozen media release before/after generation. Candidate artifacts are not app data and expire after seven days. The production version is not changed on errors or success.

## Remaining release gates
1. Validate real providers, including NOAA-20/21 CSV schema and observation times, Onionoo timestamp/coverage and OONI aggregation completeness.
2. Design a versioned, independently signed dynamic snapshot channel with last-known-good retention and explicit stale/failed status in the UI. Keep old readers compatible.
3. Promote matching UI, manifest and data changes together; test Android/Tor and offline behavior. Do not silently substitute newer unverified files into an existing frozen publication.
4. Add daily media, SDR, webcam and navigation checks only after individual quality/rights checks. Add modular SQLite exports after checking actual consumers. No new VPS service is needed for phase 1.

Thresholds in the validators are conservative review gates, not guarantees that every record is correct or current. A failed gate must be diagnosed rather than bypassed by reporting success.
