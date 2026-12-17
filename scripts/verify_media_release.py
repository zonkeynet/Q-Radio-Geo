#!/usr/bin/env python3
"""Verify the frozen media candidate without network requests or generated-file writes."""
import argparse
from collections import Counter
from contextlib import closing
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import tempfile

FILES = frozenset({
    'data/stations.json', 'data/places.json', 'data/countries.json',
    'data/summary.json', 'data/tv.json', 'db/qp1ng.sqlite.gz',
    'sw-manifest.json', 'sw.js', 'index.html',
})
FIELDS = ['id', 'place_id', 'title', 'stream_url', 'homepage', 'codec', 'bitrate', 'hls']
CATALOG_FILES = FILES - {'sw-manifest.json', 'sw.js', 'index.html'}
MAX_DATABASE_BYTES = 512 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load_manifest(path):
    manifest = json.loads(Path(path).read_text(encoding='utf-8'))
    require(manifest.get('schema_version') == 1, 'Unknown release manifest schema')
    files = manifest.get('files')
    require(isinstance(files, list) and len(files) == len(FILES), 'Release file allowlist differs')
    require(all(isinstance(f, dict) and isinstance(f.get('path'), str) for f in files), 'Invalid release entry')
    require({f['path'] for f in files} == FILES, 'Release paths must match the fixed allowlist exactly')
    for entry in files:
        require(bool(re.fullmatch('[0-9a-f]{64}', str(entry.get('sha256', '')))), 'Invalid release checksum')
        size = entry.get('bytes')
        require(type(size) is int and 0 < size <= 64 * 1024 * 1024, 'Invalid release file size')
    expected = manifest.get('counts', {})
    require(set(expected) == {'stations', 'places', 'countries', 'tv_channels'}, 'Invalid release counts')
    require(all(type(v) is int and v > 0 for v in expected.values()), 'Invalid release count value')
    provenance = manifest.get('provenance', {})
    for field in ('source_commit', 'staged_commit'):
        require(bool(re.fullmatch('[0-9a-f]{40}', str(provenance.get(field, '')))), 'Invalid provenance commit')
    require(bool(re.fullmatch('[0-9a-f]{64}', str(provenance.get('artifact_sha256', '')))), 'Invalid artifact checksum')
    for field in ('run_id', 'artifact_id'):
        require(type(provenance.get(field)) is int and provenance[field] > 0, 'Invalid artifact provenance')
    return manifest


def verify_files(root, manifest, selected=FILES):
    root = Path(root).resolve()
    for entry in manifest['files']:
        if entry['path'] not in selected:
            continue
        path = root / entry['path']
        require(path.resolve().is_relative_to(root) and not path.is_symlink(), 'Release path escapes the site')
        require(path.is_file(), f'Missing release file: {entry["path"]}')
        require(path.stat().st_size == entry['bytes'], f'Release size differs: {entry["path"]}')
        require(hashlib.sha256(path.read_bytes()).hexdigest() == entry['sha256'], f'Release checksum differs: {entry["path"]}')


def expand_stations(payload):
    require(payload.get('schema_version') == 2 and payload.get('payload_kind') == 'radio_stations', 'Invalid station schema')
    require(payload.get('fields') == FIELDS, 'Invalid station fields')
    n, columns, values = payload.get('count'), payload.get('columns'), payload.get('values', {})
    require(type(n) is int and n > 0 and isinstance(columns, list) and len(columns) == len(FIELDS), 'Invalid station columns')
    require(all(isinstance(c, list) and len(c) == n for c in columns), 'Station column lengths differ')
    rows = []
    for i in range(n):
        row = {}
        for field, column in zip(FIELDS, columns):
            value = column[i]
            if field in values:
                table = values[field]
                require(isinstance(table, list) and type(value) is int and 0 <= value < len(table), 'Invalid station value index')
                value = table[value]
            if value is not None:
                row[field] = value
        rows.append(row)
    return rows


def verify_catalog(root, manifest):
    read = lambda name: json.loads((Path(root) / 'data' / (name + '.json')).read_text(encoding='utf-8'))
    payload, summary, places, countries, tv = (read(n) for n in ('stations', 'summary', 'places', 'countries', 'tv'))
    stations = expand_stations(payload)
    counts = dict(stations=len(stations), places=len(places), countries=len(countries), tv_channels=len(tv['channels']))
    require(counts == manifest['counts'], 'Release counts differ from the frozen manifest')
    require(all(summary.get(k) == counts[k] for k in ('stations', 'places', 'countries')), 'Summary counts differ')
    require(payload.get('generated_at') and payload['generated_at'] == summary.get('generated_at'), 'Mixed catalog versions')
    ids = {s['id'] for s in stations}
    place_ids = {p['id'] for p in places}
    require(len(ids) == len(stations) and len(place_ids) == len(places), 'Duplicate radio ID')
    require(all(s['place_id'] in place_ids for s in stations), 'Orphan radio station')
    require(all(s['stream_url'].startswith('https://') for s in stations), 'Non-HTTPS station stream')
    per_place = Counter(s['place_id'] for s in stations)
    require(all(p['count'] == per_place[p['id']] for p in places), 'Place station counts differ')
    aliases = summary.get('station_aliases', {})
    require(all(old not in ids and target in ids for old, target in aliases.items()), 'Invalid station alias')
    require(all(station_id in ids for station_id in summary.get('manual_station_sources', {})), 'Missing curated station')
    return stations, places, summary


def verify_database(root, stations, places, summary):
    # Never open or regenerate a database in the checkout. Bound the inflated size.
    with tempfile.TemporaryDirectory(prefix='qglobe-verify-') as work:
        path = Path(work) / 'candidate.sqlite'
        size = 0
        with gzip.open(Path(root) / 'db/qp1ng.sqlite.gz', 'rb') as source, path.open('wb') as output:
            while chunk := source.read(1024 * 1024):
                size += len(chunk)
                require(size <= MAX_DATABASE_BYTES, 'Database exceeds decompression limit')
                output.write(chunk)
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
            db.execute('PRAGMA query_only=ON')
            require(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)], 'SQLite integrity failed')
            curated = summary.get('manual_station_sources', {})
            expected = sorted((s['id'], s['place_id'], s['title'], s['stream_url'], s.get('homepage'), s.get('codec'),
                               s.get('bitrate'), s.get('hls', 0), 'curated-radio' if s['id'] in curated else 'radio-browser') for s in stations)
            require(db.execute('SELECT id,place_id,title,stream_url,homepage,codec,bitrate,hls,source FROM radio_stations ORDER BY id').fetchall() == expected,
                    'SQLite radio station records differ from JSON')
            precision = {None: 'city', 'r': 'region', 'n': 'country'}
            expected_places = sorted((p['id'], p['city'], p['country'], p['lat'], p['lng'], p['count'], precision.get(p.get('loc'), 'city')) for p in places)
            require(db.execute('SELECT id,name,country,lat,lon,station_count,precision FROM radio_places ORDER BY id').fetchall() == expected_places,
                    'SQLite radio place records differ from JSON')
            require(db.execute('SELECT COUNT(*) FROM radio_stations s LEFT JOIN radio_places p ON s.place_id=p.id WHERE p.id IS NULL').fetchone()[0] == 0,
                    'SQLite orphan radio station')
    return size


def verify_release(root, manifest_path, *, catalog_only=False):
    manifest = load_manifest(manifest_path)
    selected = CATALOG_FILES if catalog_only else FILES
    verify_files(root, manifest, selected)
    stations, places, summary = verify_catalog(root, manifest)
    size = verify_database(root, stations, places, summary)
    # Also detect writes made while the database was being checked.
    verify_files(root, manifest, selected)
    return {'verified': True, 'scope': 'catalog-only' if catalog_only else 'full-frozen-release', 'release_files': len(selected), 'counts': manifest['counts'],
            'database_bytes': size, 'catalogs_regenerated': False, 'provenance': manifest['provenance']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--catalog-only', action='store_true', help='Verify the six frozen catalog/database files; validate a new app shell separately')
    args = parser.parse_args()
    print(json.dumps(verify_release(args.root, args.manifest or args.root / 'scripts/media-release.json', catalog_only=args.catalog_only), indent=2))
