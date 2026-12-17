"""Negative-path tests for the frozen release verifier; no live data or network."""
from contextlib import closing
import copy
import gzip
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import verify_media_release as release


class FrozenReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='qglobe-release-test-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for folder in ('data', 'db', 'scripts'):
            (self.root / folder).mkdir()
        self.station = {'id': 'a1', 'place_id': 'p1', 'title': 'Radio test', 'stream_url': 'https://example.test/stream'}
        self.place = {'id': 'p1', 'city': 'Test city', 'country': 'Test', 'lat': 1.0, 'lng': 2.0, 'count': 1}
        self.payload = {'schema_version': 2, 'payload_kind': 'radio_stations', 'generated_at': 'frozen',
                        'count': 1, 'fields': release.FIELDS, 'values': {},
                        'columns': [[self.station.get(f)] for f in release.FIELDS]}
        self.summary = {'stations': 1, 'places': 1, 'countries': 1, 'generated_at': 'frozen'}
        for name, value in {'stations': self.payload, 'places': [self.place], 'countries': [{'country': 'Test'}],
                            'summary': self.summary, 'tv': {'channels': [{'id': 'tv1'}]}}.items():
            self.write_json('data/' + name + '.json', value)
        for name in ('sw-manifest.json', 'sw.js', 'index.html'):
            (self.root / name).write_bytes(b'frozen fixture\n')
        self.write_database()
        self.manifest_path = self.root / 'scripts/media-release.json'
        self.manifest = {'schema_version': 1, 'provenance': {'source_commit': 'a' * 40, 'staged_commit': 'b' * 40,
                         'artifact_sha256': 'c' * 64, 'run_id': 1, 'artifact_id': 2},
                         'counts': {'stations': 1, 'places': 1, 'countries': 1, 'tv_channels': 1}, 'files': []}
        self.refresh_hashes()

    def write_json(self, name, value):
        (self.root / name).write_text(json.dumps(value), encoding='utf-8')

    def write_database(self, title='Radio test'):
        with closing(sqlite3.connect(':memory:')) as db:
            db.executescript('CREATE TABLE radio_stations (id,place_id,title,stream_url,homepage,codec,bitrate,hls,source);'
                             'CREATE TABLE radio_places (id,name,country,lat,lon,station_count,precision);')
            db.execute('INSERT INTO radio_stations VALUES (?,?,?,?,?,?,?,?,?)',
                       ('a1', 'p1', title, 'https://example.test/stream', None, None, None, 0, 'radio-browser'))
            db.execute('INSERT INTO radio_places VALUES (?,?,?,?,?,?,?)', ('p1', 'Test city', 'Test', 1.0, 2.0, 1, 'city'))
            db.commit()
            (self.root / 'db/qp1ng.sqlite.gz').write_bytes(gzip.compress(db.serialize(), mtime=0))

    def refresh_hashes(self):
        self.manifest['files'] = [{'path': name, 'sha256': hashlib.sha256((self.root / name).read_bytes()).hexdigest(),
                                   'bytes': (self.root / name).stat().st_size} for name in sorted(release.FILES)]
        self.write_json('scripts/media-release.json', self.manifest)

    def verify(self):
        return release.verify_release(self.root, self.manifest_path)

    def test_complete_fixture_passes_and_all_source_bytes_stay_unchanged(self):
        before = {name: (self.root / name).read_bytes() for name in release.FILES}
        self.assertTrue(self.verify()['verified'])
        self.assertEqual(before, {name: (self.root / name).read_bytes() for name in release.FILES})
        self.assertEqual(list((self.root / 'db').iterdir()), [self.root / 'db/qp1ng.sqlite.gz'])

    def test_catalog_scope_allows_new_shell_but_checks_catalog_bytes(self):
        (self.root / 'index.html').write_bytes(b'new app shell')
        with self.assertRaises(ValueError):
            self.verify()
        result = release.verify_release(self.root, self.manifest_path, catalog_only=True)
        self.assertEqual(result['scope'], 'catalog-only')
        self.assertEqual(result['release_files'], 6)
        (self.root / 'data/tv.json').write_bytes(b'corrupted catalog')
        with self.assertRaises(ValueError):
            release.verify_release(self.root, self.manifest_path, catalog_only=True)

    def test_missing_file_rejected(self):
        (self.root / 'index.html').unlink()
        with self.assertRaisesRegex(ValueError, 'Missing release file'):
            self.verify()

    def test_same_size_content_tampering_rejected(self):
        path = self.root / 'index.html'
        path.write_bytes(b'changed fixture\n'[:path.stat().st_size].ljust(path.stat().st_size, b' '))
        with self.assertRaisesRegex(ValueError, 'checksum differs'):
            self.verify()

    def test_path_traversal_absolute_and_duplicate_entries_rejected(self):
        for name in ('../outside', '/outside', 'C:\\outside', self.manifest['files'][1]['path']):
            bad = copy.deepcopy(self.manifest)
            bad['files'][0]['path'] = name
            self.write_json('scripts/media-release.json', bad)
            with self.assertRaisesRegex(ValueError, 'allowlist'):
                self.verify()

    def test_invalid_hash_size_and_counts_rejected(self):
        for mutate in (lambda x: x['files'][0].update(sha256='z' * 64),
                       lambda x: x['files'][0].update(bytes=True),
                       lambda x: x['counts'].update(stations=-1)):
            bad = copy.deepcopy(self.manifest)
            mutate(bad)
            self.write_json('scripts/media-release.json', bad)
            with self.assertRaises(ValueError):
                self.verify()

    def test_recomputed_hashes_cannot_hide_mixed_catalog_generation(self):
        self.summary['generated_at'] = 'another release'
        self.write_json('data/summary.json', self.summary)
        self.refresh_hashes()
        with self.assertRaisesRegex(ValueError, 'Mixed catalog versions'):
            self.verify()

    def test_recomputed_hashes_cannot_hide_wrong_summary_count(self):
        self.summary['stations'] = 2
        self.write_json('data/summary.json', self.summary)
        self.refresh_hashes()
        with self.assertRaisesRegex(ValueError, 'Summary counts differ'):
            self.verify()

    def test_recomputed_hashes_cannot_hide_different_sqlite_record(self):
        self.write_database(title='Incorrect station')
        self.refresh_hashes()
        with self.assertRaisesRegex(ValueError, 'station records differ'):
            self.verify()

    def test_database_decompression_is_bounded(self):
        with patch.object(release, 'MAX_DATABASE_BYTES', 16):
            with self.assertRaisesRegex(ValueError, 'decompression limit'):
                self.verify()

    def test_invalid_station_columns_and_dictionary_indices_rejected(self):
        bad = copy.deepcopy(self.payload)
        bad['columns'][0] = []
        with self.assertRaisesRegex(ValueError, 'column lengths'):
            release.expand_stations(bad)
        bad = copy.deepcopy(self.payload)
        bad['values'] = {'place_id': [None, 'p1']}
        for value in (True, -1, 2, '1'):
            bad['columns'][1] = [value]
            with self.assertRaisesRegex(ValueError, 'value index'):
                release.expand_stations(bad)

    def test_orphan_and_invalid_alias_rejected(self):
        self.payload['columns'][1] = ['missing']
        self.write_json('data/stations.json', self.payload)
        self.refresh_hashes()
        with self.assertRaisesRegex(ValueError, 'Orphan'):
            self.verify()
        self.payload['columns'][1] = ['p1']
        self.write_json('data/stations.json', self.payload)
        self.summary['station_aliases'] = {'old': 'missing'}
        self.write_json('data/summary.json', self.summary)
        self.refresh_hashes()
        with self.assertRaisesRegex(ValueError, 'alias'):
            self.verify()


if __name__ == '__main__':
    unittest.main()
