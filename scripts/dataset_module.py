"""Independent SQLite candidates from a validated JSON/report pair. No production publication or signing."""
import argparse
from contextlib import contextmanager, closing
import datetime as dt
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile

DATASETS = frozenset(('fires', 'tor', 'internet', 'migration', 'conflict', 'embassies', 'wifi'))
MAX_SOURCE = 64 * 1024 * 1024
MAX_DATABASE = 128 * 1024 * 1024
MAX_COMPRESSED = 64 * 1024 * 1024
APPLICATION_ID = 0x51474C42  # QGLB
SCALE = 1000000


def require(value, message):
    if not value:
        raise ValueError(message)


def strict_json(raw):
    def constant(_):
        raise ValueError('Non-finite JSON number')
    return json.loads(raw, parse_constant=constant)


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def digest(path):
    with Path(path).open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def rows_for(dataset, value):
    rows = value.get('relays' if dataset == 'tor' else 'items')
    require(isinstance(rows, list) and rows, 'Empty module')
    seen = set()
    for row in rows:
        require(isinstance(row, dict), 'Invalid row')
        source_id = row.get('fingerprint' if dataset == 'tor' else 'id')
        require(isinstance(source_id, str) and 0 < len(source_id) <= 512 and source_id not in seen, 'Invalid or duplicate ID')
        seen.add(source_id)
        if dataset == 'tor':
            point = value.get('points', {}).get(row.get('country'))
            lat, lon = point if isinstance(point, list) and len(point) == 2 else (None, None)
            precision = 'country-label' if lat is not None else 'unlocated'  # never the relay's actual position
        else:
            lat, lon, precision = row.get('lat'), row.get('lng'), 'country-label' if dataset == 'internet' else 'source'
        require(lat is None and lon is None and dataset == 'tor' or number(lat) and number(lon) and -90 <= lat <= 90 and -180 <= lon <= 180, 'Invalid position')
        observed = row.get('t') if dataset == 'fires' else row.get('d')
        require(observed is None or isinstance(observed, str), 'Invalid observation date')
        kind = row.get('kind') or (row.get('g') if dataset == 'migration' else None)
        require(kind is None or isinstance(kind, str), 'Invalid kind')
        yield source_id, lat, lon, observed, kind, precision, encoded(row)


SCHEMA = """
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE features(
    row_id INTEGER PRIMARY KEY, source_id TEXT UNIQUE NOT NULL,
    latitude REAL, longitude REAL, observed_at TEXT, kind TEXT,
    location_precision TEXT NOT NULL, payload TEXT NOT NULL,
    CHECK((latitude IS NULL AND longitude IS NULL) OR
          (latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
);
CREATE VIRTUAL TABLE feature_bounds USING rtree_i32(row_id, south, north, west, east);
CREATE INDEX features_observed ON features(observed_at);
CREATE INDEX features_kind ON features(kind);
"""


def spatial_order(row):
    # Cluster nearby payloads on disk. External IDs stay stable; row_id belongs to one generation only.
    def spread(value):
        value = (value | value << 16) & 0x0000FFFF0000FFFF
        value = (value | value << 8) & 0x00FF00FF00FF00FF
        value = (value | value << 4) & 0x0F0F0F0F0F0F0F0F
        value = (value | value << 2) & 0x3333333333333333
        return (value | value << 1) & 0x5555555555555555
    source_id, lat, lon, *_ = row
    return (spread(round((lon + 180) * 1000)) | spread(round((lat + 90) * 1000)) << 1, source_id) if lat is not None else (1 << 63, source_id)


def build_module(dataset, source_path, report_path, output):
    require(dataset in DATASETS, 'Unknown dataset')
    source_path, report_path, output = Path(source_path), Path(report_path), Path(output).resolve()
    require(not source_path.is_symlink() and source_path.stat().st_size <= MAX_SOURCE, 'Source exceeds size limit or is a symlink')
    require(not report_path.is_symlink() and report_path.stat().st_size <= 1024 * 1024, 'Invalid report')
    with source_path.open('rb') as source:
        raw = source.read(MAX_SOURCE + 1)
    require(len(raw) <= MAX_SOURCE, 'Source exceeds size limit')
    source_hash = hashlib.sha256(raw).hexdigest()
    report, value = strict_json(report_path.read_bytes()), strict_json(raw)
    entries = report.get('datasets')
    require(isinstance(entries, list), 'Missing report entries')
    matches = [entry for entry in entries if entry.get('id') == dataset]
    require(len(matches) == 1, 'Missing or duplicate dataset report')
    entry = matches[0]
    require(entry.get('status') == 'candidate' and entry.get('sha256') == source_hash and entry.get('bytes') == len(raw), 'Candidate checksum/report mismatch')
    require(isinstance(value, dict) and isinstance(value.get('sources'), dict) and value['sources'], 'Missing source attribution')
    generated = value.get('generated_at')
    require(isinstance(generated, str) and generated.endswith('Z'), 'Invalid generation')
    timestamp = dt.datetime.fromisoformat(generated.replace('Z', '+00:00'))
    require(timestamp.isoformat(timespec='milliseconds').replace('+00:00', 'Z') == generated, 'Non-canonical generation')
    epoch_delta = timestamp - dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)
    version = epoch_delta.days * 86400000 + epoch_delta.seconds * 1000 + epoch_delta.microseconds // 1000
    rows = sorted(rows_for(dataset, value), key=spatial_order)
    require(type(entry.get('records')) is int and len(rows) == entry['records'], 'Report count mismatch')
    production = Path(__file__).resolve().parents[1]
    require(not any(output.is_relative_to(production / folder) for folder in ('data', 'db')), 'Output must not be a production catalog directory')
    output.mkdir(parents=True, exist_ok=True)
    destination = output / (dataset + '-' + source_hash)
    require(not destination.exists(), 'Immutable module already exists')
    with tempfile.TemporaryDirectory(prefix='.qglobe-module-', dir=output) as temp:
        work = Path(temp).resolve()
        require(work.parent == output and work.name.startswith('.qglobe-module-'), 'Invalid temporary module path')
        database = work / (dataset + '.sqlite')
        with closing(sqlite3.connect(database)) as db:
            db.execute('PRAGMA page_size=4096')
            db.execute('PRAGMA max_page_count=' + str(MAX_DATABASE // 4096))
            db.execute('PRAGMA journal_mode=DELETE')
            db.execute('PRAGMA synchronous=FULL')
            db.execute('PRAGMA application_id=' + str(APPLICATION_ID))
            db.execute('PRAGMA user_version=1')
            db.executescript(SCHEMA)
            metadata = {'module_schema': 1, 'dataset': dataset, 'generated_at': generated,
                        'version': version, 'source_sha256': source_hash,
                        'source_metadata': {key: val for key, val in value.items() if key not in ('items', 'relays')}}
            with db:
                db.executemany('INSERT INTO metadata VALUES (?,?)', ((key, encoded(val)) for key, val in metadata.items()))
                for row_id, row in enumerate(rows, 1):
                    db.execute('INSERT INTO features VALUES (?,?,?,?,?,?,?,?)', (row_id, *row))
                    _, lat, lon, *_ = row
                    if lat is not None:
                        db.execute('INSERT INTO feature_bounds VALUES (?,?,?,?,?)', (row_id, math.floor(lat * SCALE), math.ceil(lat * SCALE), math.floor(lon * SCALE), math.ceil(lon * SCALE)))
            require(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)], 'Module integrity failure')
            require(db.execute("SELECT rtreecheck('feature_bounds')").fetchone()[0] == 'ok', 'Spatial index integrity failure')
            located = db.execute('SELECT count(*) FROM feature_bounds').fetchone()[0]
            require(db.execute('SELECT count(*) FROM features').fetchone()[0] == len(rows), 'Module count mismatch')
        require(database.stat().st_size <= MAX_DATABASE, 'Database exceeds size limit')
        compressed = work / (dataset + '.sqlite.gz')
        with database.open('rb') as source, compressed.open('xb') as target:
            with gzip.GzipFile(fileobj=target, mode='wb', filename='', mtime=0, compresslevel=6) as archive:
                shutil.copyfileobj(source, archive, 1024 * 1024)
        require(compressed.stat().st_size <= MAX_COMPRESSED, 'Compressed module exceeds size limit')
        manifest = {'schema_version': 1, 'publication_policy': 'candidate-only', 'dataset': dataset,
                    'generated_at': generated, 'records': len(rows), 'located_records': located,
                    'source': {'sha256': source_hash, 'bytes': len(raw)}, 'spatial_index': 'rtree_i32_e6',
                    'database': {'format': 'sqlite-3', 'schema': 1, 'application_id': APPLICATION_ID,
                                 'bytes': database.stat().st_size, 'sha256': digest(database)},
                    'download': {'name': compressed.name, 'bytes': compressed.stat().st_size, 'sha256': digest(compressed)}}
        (work / 'module.json').write_text(encoded(manifest) + '\n', encoding='utf-8', newline='\n')
        database.unlink()  # only this module's verified temporary file; the archive is the transferable artifact
        os.rename(work, destination)  # refuses to overwrite an existing nonempty generation
    return manifest, destination


@contextmanager
def open_candidate(folder):
    """Local QA reader. A candidate manifest is NOT an authenticity anchor for downloaded databases."""
    folder = Path(folder)
    manifest_path = folder / 'module.json'
    require(not manifest_path.is_symlink() and manifest_path.stat().st_size <= 16384, 'Invalid module manifest')
    manifest = strict_json(manifest_path.read_bytes())
    dataset = manifest.get('dataset')
    require(manifest.get('schema_version') == 1 and manifest.get('publication_policy') == 'candidate-only' and dataset in DATASETS, 'Unsupported module')
    download, info = manifest['download'], manifest['database']
    require(download['name'] == dataset + '.sqlite.gz' and info['schema'] == 1 and info['application_id'] == APPLICATION_ID and info['format'] == 'sqlite-3', 'Unsupported database target')
    require(type(info['bytes']) is int and 0 < info['bytes'] <= MAX_DATABASE, 'Inflated database limit')
    archive = folder / download['name']
    require(not archive.is_symlink() and archive.stat().st_size == download['bytes'] <= MAX_COMPRESSED and digest(archive) == download['sha256'], 'Archive checksum/size mismatch')
    with tempfile.TemporaryDirectory(prefix='qglobe-module-read-') as temp:
        work = Path(temp).resolve()
        require(work.parent == Path(tempfile.gettempdir()).resolve() and work.name.startswith('qglobe-module-read-'), 'Invalid temporary read path')
        database = work / 'module.sqlite'
        size = 0
        with gzip.open(archive, 'rb') as source, database.open('xb') as output:
            while chunk := source.read(min(1024 * 1024, info['bytes'] - size + 1)):
                size += len(chunk)
                require(size <= info['bytes'], 'Inflated database exceeds declared size')
                output.write(chunk)
        require(size == info['bytes'] and digest(database) == info['sha256'], 'Database checksum/size mismatch')
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
            db.execute('PRAGMA query_only=ON')
            db.execute('PRAGMA trusted_schema=OFF')
            require(db.execute('PRAGMA application_id').fetchone()[0] == APPLICATION_ID and db.execute('PRAGMA user_version').fetchone()[0] == 1, 'Wrong database identity')
            require(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)] and db.execute("SELECT rtreecheck('feature_bounds')").fetchone()[0] == 'ok', 'Module integrity failure')
            require(db.execute('SELECT count(*) FROM features').fetchone()[0] == manifest['records'], 'Database count mismatch')
            require(db.execute('SELECT count(*) FROM feature_bounds').fetchone()[0] == manifest['located_records'], 'Database spatial count mismatch')
            for key, expected in {'module_schema': 1, 'dataset': dataset, 'generated_at': manifest['generated_at'], 'source_sha256': manifest['source']['sha256']}.items():
                entry = db.execute('SELECT value FROM metadata WHERE key=?', (key,)).fetchone()
                require(entry is not None and entry[0] == encoded(expected), 'Database metadata mismatch')
            yield db, manifest


def query_bounds(db, south, north, west, east, *, limit=500, after=''):
    require(all(number(n) for n in (south, north, west, east)) and -90 <= south <= north <= 90 and -180 <= west <= 180 and -180 <= east <= 180, 'Invalid viewport')
    require(type(limit) is int and 1 <= limit <= 5000 and isinstance(after, str) and len(after) <= 512, 'Invalid query limit/cursor')
    ranges = [(west, east)] if west <= east else [(west, 180), (-180, east)]
    selected = []
    for left, right in ranges:
        sql = '''SELECT f.source_id,f.payload FROM feature_bounds r JOIN features f ON f.row_id=r.row_id
            WHERE r.north>=? AND r.south<=? AND r.east>=? AND r.west<=?
            AND f.latitude BETWEEN ? AND ? AND f.longitude BETWEEN ? AND ? AND f.source_id>?
            ORDER BY f.source_id LIMIT ?'''
        params = (math.floor(south*SCALE), math.ceil(north*SCALE), math.floor(left*SCALE), math.ceil(right*SCALE), south, north, left, right, after, limit)
        selected.extend(db.execute(sql, params).fetchall())
    return [strict_json(payload) for _, payload in sorted(selected)[:limit]]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dataset', choices=sorted(DATASETS), required=True)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    result, _ = build_module(args.dataset, args.input, args.report, args.out)
    print(json.dumps(result, indent=2))
