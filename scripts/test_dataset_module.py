"""Module boundaries, spatial queries and corruption checks; no published database writes."""
from contextlib import closing
import gzip
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import dataset_module as module


class DatasetModuleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='qglobe-module-test-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.items = [{'id': 'a', 'lat': 10, 'lng': 179.9999999, 'd': '2026-12-16', 'dead': 1, 'miss': 0},
                      {'id': 'b', 'lat': 10, 'lng': -179.9, 'd': '2026-12-16', 'dead': 0, 'miss': 2},
                      {'id': 'c', 'lat': 10.0000001, 'lng': 0, 'd': '2026-12-16', 'dead': 2, 'miss': 0}]

    def build(self, dataset='migration', value=None, modify_report=None):
        value = value or {'generated_at': '2026-12-17T00:00:00.000Z', 'sources': {'test': 'fixture'}, 'items': self.items}
        raw = json.dumps(value, ensure_ascii=False).encode()
        source, report = self.root / 'source.json', self.root / 'report.json'
        source.write_bytes(raw)
        entry = {'id': dataset, 'status': 'candidate', 'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(),
                 'records': len(value.get('relays' if dataset == 'tor' else 'items', []))}
        if modify_report:
            entry.update(modify_report)
        report.write_text(json.dumps({'datasets': [entry]}), encoding='utf-8')
        return module.build_module(dataset, source, report, self.root / 'out')

    def test_roundtrip_preserves_every_source_field_and_canonical_metadata(self):
        manifest, folder = self.build()
        self.assertEqual(manifest['publication_policy'], 'candidate-only')
        self.assertEqual(manifest['records'], 3)
        self.assertEqual(manifest['located_records'], 3)
        self.assertEqual(sorted(p.name for p in folder.iterdir()), ['migration.sqlite.gz', 'module.json'])
        with module.open_candidate(folder) as (db, opened):
            self.assertEqual(module.query_bounds(db, -90, 90, -180, 180), self.items)
            self.assertEqual(opened, manifest)
            with self.assertRaises(sqlite3.OperationalError):
                db.execute('DELETE FROM features')

    def test_antimeridian_exact_boundary_and_keyset_pagination(self):
        _, folder = self.build()
        with module.open_candidate(folder) as (db, _):
            self.assertEqual([r['id'] for r in module.query_bounds(db, 9, 10, 170, -170)], ['a', 'b'])
            self.assertEqual([r['id'] for r in module.query_bounds(db, 10, 10, 179.9999999, 180)], ['a'])
            self.assertEqual(module.query_bounds(db, 10, 10, -1, 1), [])  # nearby point lies outside exact latitude
            self.assertEqual([r['id'] for r in module.query_bounds(db, -90, 90, -180, 180, limit=1, after='a')], ['b'])
            for args in [(11, 10, 0, 0), (0, 1, -181, 1), (float('nan'), 1, 0, 1)]:
                with self.assertRaises(ValueError):
                    module.query_bounds(db, *args)

    def test_tor_keeps_unlocated_relays_and_marks_country_points(self):
        value = {'generated_at': '2026-12-17T00:00:00.000Z', 'sources': {'test': 'fixture'}, 'points': {'it': [42, 12]},
                 'relays': [{'fingerprint': 'a', 'country': 'it'}, {'fingerprint': 'b', 'country': 'zz'}]}
        manifest, folder = self.build('tor', value)
        self.assertEqual(manifest['records'], 2)
        self.assertEqual(manifest['located_records'], 1)
        with module.open_candidate(folder) as (db, _):
            self.assertEqual(db.execute('SELECT DISTINCT location_precision FROM features ORDER BY 1').fetchall(), [('country-label',), ('unlocated',)])
            self.assertEqual(len(module.query_bounds(db, -90, 90, -180, 180)), 1)
            self.assertEqual(db.execute('SELECT count(*) FROM features WHERE latitude IS NULL').fetchone()[0], 1)

    def test_invalid_input_never_leaves_a_partial_generation(self):
        for change in ({'sha256': '0' * 64}, {'bytes': 1}, {'records': 99}, {'status': 'failed'}):
            with self.assertRaises(ValueError):
                self.build(modify_report=change)
        self.items[1]['id'] = 'a'
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            self.build()
        self.assertEqual(list((self.root / 'out').iterdir()) if (self.root / 'out').exists() else [], [])

    def test_internet_points_are_country_aggregates(self):
        _, folder = self.build('internet')
        with module.open_candidate(folder) as (db, _):
            self.assertEqual(db.execute('SELECT DISTINCT location_precision FROM features').fetchall(), [('country-label',)])

    def test_invalid_coordinates_and_sql_like_ids_are_handled_as_data(self):
        self.items[0]['lat'] = True
        with self.assertRaisesRegex(ValueError, 'position'):
            self.build()
        self.items[0]['lat'] = 10
        self.items[0]['id'] = "'; DROP TABLE features; --"
        _, folder = self.build()
        with module.open_candidate(folder) as (db, _):
            self.assertEqual(db.execute('SELECT count(*) FROM features').fetchone()[0], 3)
            self.assertEqual(module.query_bounds(db, -90, 90, -180, 180)[0]['id'], self.items[0]['id'])

    def test_corrupted_archive_and_decompression_overrun_are_rejected(self):
        manifest, folder = self.build()
        archive = folder / 'migration.sqlite.gz'
        raw = archive.read_bytes()
        archive.write_bytes(bytes([raw[0] ^ 1]) + raw[1:])
        with self.assertRaisesRegex(ValueError, 'Archive checksum'):
            with module.open_candidate(folder):
                self.fail('corrupted module opened')
        archive.write_bytes(raw)
        manifest['database']['bytes'] = 1
        (folder / 'module.json').write_text(json.dumps(manifest), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'exceeds declared size'):
            with module.open_candidate(folder):
                self.fail('decompression overrun accepted')

    def test_generation_is_immutable_and_old_database_is_not_rewritten(self):
        _, folder = self.build()
        before = {p.name: p.read_bytes() for p in folder.iterdir()}
        with self.assertRaisesRegex(ValueError, 'already exists'):
            self.build()
        self.assertEqual(before, {p.name: p.read_bytes() for p in folder.iterdir()})

    def test_metadata_version_preserves_exact_milliseconds(self):
        value = {'generated_at': '2026-12-17T00:00:00.001Z', 'sources': {'test': 'fixture'}, 'items': self.items}
        _, folder = self.build(value=value)
        with module.open_candidate(folder) as (db, _):
            self.assertEqual(db.execute('SELECT value FROM metadata WHERE key=?', ('version',)).fetchone()[0], '1797465600001')

    def test_target_name_cannot_escape_generation(self):
        manifest, folder = self.build()
        manifest['download']['name'] = '../other.sqlite.gz'
        (folder / 'module.json').write_text(json.dumps(manifest), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'target'):
            with module.open_candidate(folder):
                self.fail('escaped module accepted')

    def test_database_size_limit_aborts_before_publishing_directory(self):
        self.items *= 500
        self.items = [{**row, 'id': str(n), 'extra': 'x' * 4096} for n, row in enumerate(self.items)]
        with patch.object(module, 'MAX_DATABASE', 65536), self.assertRaises(sqlite3.DatabaseError):
            self.build()
        self.assertEqual(list((self.root / 'out').iterdir()), [])


if __name__ == '__main__':
    unittest.main()
