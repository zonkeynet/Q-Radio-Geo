"""Release cleanup simulations. No Filebase/Cloudflare credentials or requests."""
import copy
import unittest
from ipfs_versions import plan_versions

OLD = 'bafy' + 'a' * 55
NEW = 'bafy' + 'b' * 55
OTHER = 'bafy' + 'c' * 55
NOW = 'globe-333333333333.car'
BEFORE = 'globe-222222222222.car'
STALE = 'globe-111111111111.car'


class ReleaseVersionTests(unittest.TestCase):
    def setUp(self):
        self.inventory = [{'key': NOW, 'cid': NEW}, {'key': BEFORE, 'cid': OLD}, {'key': STALE, 'cid': OTHER}]

    def test_keeps_new_pin_and_actual_previous_live_pin(self):
        result = plan_versions(self.inventory, NOW, NEW, [OLD])
        self.assertEqual(result['keep'], sorted([NOW, BEFORE]))
        self.assertEqual(result['delete'], [STALE])

    def test_input_order_and_duplicate_previous_cids_do_not_change_plan(self):
        self.assertEqual(plan_versions(self.inventory, NOW, NEW, [OLD]),
                         plan_versions(list(reversed(self.inventory)), NOW, NEW, [OLD, OLD]))

    def test_missing_previous_pin_refuses_all_cleanup(self):
        with self.assertRaisesRegex(ValueError, 'previous live CID'):
            plan_versions(self.inventory[:1], NOW, NEW, [OLD])

    def test_first_publish_preserves_all_existing_objects(self):
        self.assertEqual(plan_versions(self.inventory, NOW, NEW, [])['delete'], [])

    def test_idempotent_same_cid_rerun_preserves_previous_backup(self):
        self.assertEqual(plan_versions(self.inventory, NOW, NEW, [NEW])['delete'], [])

    def test_multiple_prior_domain_cids_are_all_retained(self):
        self.assertEqual(plan_versions(self.inventory, NOW, NEW, [OLD, OTHER])['delete'], [])

    def test_unknown_pinning_state_is_preserved(self):
        inventory = self.inventory + [{'key': 'globe-444444444444.car', 'cid': None}]
        self.assertIn('globe-444444444444.car', plan_versions(inventory, NOW, NEW, [OLD])['keep'])

    def test_current_pin_must_match_expected_cid(self):
        for key, cid in [(NOW, OLD), ('globe-999999999999.car', NEW)]:
            with self.assertRaisesRegex(ValueError, 'current key'):
                plan_versions(self.inventory, key, cid, [OLD])

    def test_foreign_prefix_path_or_injected_key_is_rejected(self):
        for key in ['other-111111111111.car', '../globe-111111111111.car', 'globe-111111111111.car; rm', 'globe-abc.car']:
            bad = copy.deepcopy(self.inventory)
            bad[2]['key'] = key
            with self.assertRaises(ValueError):
                plan_versions(bad, NOW, NEW, [OLD])

    def test_duplicate_keys_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            plan_versions(self.inventory + [self.inventory[1]], NOW, NEW, [OLD])

    def test_malformed_cids_and_metadata_are_rejected(self):
        for previous in [None, ['bad CID'], [True], [OLD] * 17]:
            with self.assertRaises(ValueError):
                plan_versions(self.inventory, NOW, NEW, previous)
        for inventory in [[], [{}], self.inventory + [{'key': 'globe-444444444444.car', 'cid': 'bad CID'}]]:
            with self.assertRaises(ValueError):
                plan_versions(inventory, NOW, NEW, [OLD])

    def test_planner_does_not_mutate_source_inventory(self):
        before = copy.deepcopy(self.inventory)
        plan_versions(self.inventory, NOW, NEW, [OLD])
        self.assertEqual(before, self.inventory)


if __name__ == '__main__':
    unittest.main()
