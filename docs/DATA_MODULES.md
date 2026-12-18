# Modular SQLite candidates

`scripts/dataset_module.py` exports one independently replaceable SQLite candidate for each dynamic dataset. It runs after the existing JSON/report quality gates in the Data Engine. The published `db/qp1ng.sqlite.gz`, JSON snapshots and app reader are unchanged. SQLite candidates are saved inside the seven-day Actions artifact; `stage_data.mjs` continues to publish JSON only.

## Contract

An immutable generation directory `<dataset>-<source-sha256>/` contains `module.json` and `<dataset>.sqlite.gz`. Its manifest identifies `sqlite-3`, module schema 1, application ID `0x51474C42`, source JSON length/hash, database length/hash, archive length/hash, generation and record/location counts. Gzip timestamps and filenames are normalized. The source/report pair must match exactly; failed, duplicate or mismatched report entries are rejected. Existing generations are never overwritten.

The database has `metadata`, `features` and `feature_bounds` tables. `features.source_id` is the stable source ID; its numeric `row_id` is local to one generation. Full source records remain in JSON payloads, with separate coordinates, observation date, kind and location precision. Source attribution, freshness fields and raw source reports are retained in metadata. Tor coordinates are explicitly country label points; unlocated relays remain in the database with no fabricated coordinates.

Payload rows are physically clustered by a deterministic Morton spatial order. The R-tree stores outward-rounded integer microdegree bounds; exact original coordinates filter the result afterward. This avoids float-index boundary omissions and handles queries crossing the antimeridian. Queries use bound parameters, stable ID ordering, bounded results and keyset pagination. The exporter uses no STRICT tables, JSONB or SQL JSON-function dependency. A future Android reader must still probe its SQLite build for R-tree support. [SQLite R-tree documentation](https://www.sqlite.org/rtree.html), [SQLite file format](https://www.sqlite.org/fileformat2.html).

Exports are built in a private temporary directory with transactions, a page-count limit, SQLite integrity and R-tree checks. Only the completed archive/manifest directory is renamed into place. Limits: 64 MiB input, 128 MiB inflated database, 64 MiB archive. Local QA checks both hashes, bounded inflation, database identity, metadata, counts and integrity before opening query-only/immutable connections. No WAL sidecar is distributed.

**These are unsigned candidates.** A checksum manifest is not an authenticity anchor. Do not fetch a candidate manifest from a remote host and treat it as trusted. Before production distribution, introduce a versioned signed module statement binding dataset, schema, generation/version, expiry, source JSON hash and exact archive/inflated hashes and limits. Keep the existing JSON DSSE role and reader compatible. Native installation must retain the previous module until the new signature, bounded inflation, integrity and schema checks pass, then swap atomically with an anti-rollback watermark.

## Run

```sh
python scripts/test_dataset_module.py
python scripts/dataset_module.py --dataset fires --input out/osint/fires.json --report out/osint/report.json --out out/modules
```

`open_candidate()` and `query_bounds()` are local QA helpers, not an authenticated app downloader. Output cannot be the checkout's production `data/` or `db/` directories.

## Measurements, 2026-12-17

Five real candidates were exported and checked against a linear reference across 265 viewports, including world and antimeridian queries. All IDs/results matched. The query plans used the spatial virtual-table index. Eleven deterministic tests cover roundtrip, country/unknown location precision, SQL-like IDs, exact boundaries, pagination, corrupted archives, decompression overrun, immutable generations, output size limits and exact millisecond versions.

| Dataset | Records | JSON gzip MB | SQLite gzip MB | Median viewport ms | Reference ID scan ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fires | 100,344 | 3.05 | 11.28 | 0.119 | 6.503 |
| Tor | 10,093 | 0.97 | 1.60 | 0.029 | 0.605 |
| OONI | 174 | 0.013 | 0.028 | 0.015 | 0.011 |
| Migration | 22,981 | 1.12 | 2.44 | 0.054 | 1.533 |
| Conflict | 74,863 | 3.30 | 6.19 | 0.100 | 6.083 |

These are illustrative local measurements on SQLite 3.45.3, not mobile performance guarantees. Dense/global viewports have higher costs: fire query p95 was 18.298 ms. Inflation plus integrity checks ranged from about 13 ms to 1.1 seconds and should happen once at module installation. See `dataset-module-benchmark-2026-12-17.json` for exact sizes, hashes and plans.

Indexed modules help selective offline queries on large layers. Their archives are larger than compressed JSON, and OONI has only 174 rows. Keep JSON as the current web transport and measure native memory, install time and query costs before choosing SQLite per layer. Spatial clustering reduced fire archive size from 13.79 to 11.28 MB and conflict from 8.46 to 6.19 MB in these prototype builds; binary schema/transfer optimization remains a release gate.

## Other verified gates

Two actual scheduled rapid Data Engine runs succeeded: [49904613918](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/49904613918) and [49953710904](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/49953710904), both on phase-1 commit `870dce6`. These confirm scheduler execution for fires/Tor; they do not prove signed publication, other schedule groups or a fixed timing SLA.

On 2026-12-18, the dedicated Actions secret and enable variable were configured and all three publication groups passed on `d1767bd`: [rapid](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/50220777269), [daily](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/50220780339), [humanitarian](https://github.com/zonkeynet/Q-Radio-Geo/actions/runs/50220782863). The publisher queue retains pending runs, and staging supports both single-artifact and multi-artifact download layouts.

The deployed WebCrypto reader verified all five served datasets, with 86,097 fires, 9,946 relays, 175 OONI countries, 22,985 migration records and 74,863 conflict records. An altered payload was rejected while the verified copy remained available. A read-only probe through the connected Pixel's existing app Tor downloaded the globe page and OONI payload and checked its pinned Ed25519 signature and exact hash. This qualifies the JSON reader activation; it does not qualify a SQLite importer or a patched Android WebView cold start. The Samsung transport retest and physical cold-start regression remain pending.

The JSON reader is enabled with its packaged fallback and freshness labels. Android app mode remains memory-only for verified dynamic data, preserving the existing storage opt-in boundary. Native module consumption, trusted module distribution, durable synchronization and dashboard administration remain separate work. Candidate module manifests are still unsigned and must not be loaded as trusted app databases.
