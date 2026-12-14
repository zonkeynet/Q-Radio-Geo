#!/usr/bin/env python3
"""Plan version cleanup after a verified DNSLink change; never performs network or deletion."""
import argparse
import json
from pathlib import Path
import re

KEY = re.compile(r'^globe-[0-9a-f]{12}\.car$')
CID = re.compile(r'^[A-Za-z0-9]{20,128}$')


def plan_versions(inventory, current_key, current_cid, previous_cids):
    if not isinstance(inventory, list) or not 1 <= len(inventory) <= 1000:
        raise ValueError('Invalid version inventory')
    if not isinstance(current_key, str) or not KEY.fullmatch(current_key) or not isinstance(current_cid, str) or not CID.fullmatch(current_cid):
        raise ValueError('Invalid current pin')
    if not isinstance(previous_cids, list) or len(previous_cids) > 16 or any(not isinstance(cid, str) or not CID.fullmatch(cid) for cid in previous_cids):
        raise ValueError('Invalid previous DNSLink CIDs')
    entries = {}
    for entry in inventory:
        if not isinstance(entry, dict) or set(entry) != {'key', 'cid'}:
            raise ValueError('Invalid version entry')
        key, cid = entry['key'], entry['cid']
        if not isinstance(key, str) or not KEY.fullmatch(key) or key in entries:
            raise ValueError('Invalid or duplicate version key')
        if cid is not None and (not isinstance(cid, str) or not CID.fullmatch(cid)):
            raise ValueError('Invalid pinned CID')
        entries[key] = cid
    if entries.get(current_key) != current_cid:
        raise ValueError('The current key is not pinned to the new CID')
    previous = sorted(set(previous_cids) - {current_cid})
    keep = {current_key} | {key for key, cid in entries.items() if cid is None}
    # First publish and idempotent reruns cannot establish a distinct previous live version.
    if not previous:
        return {'keep': sorted(entries), 'delete': [], 'currentCid': current_cid,
                'previousCids': [], 'reason': 'no-distinct-previous-live-cid'}
    for cid in previous:
        matches = sorted(key for key, value in entries.items() if value == cid)
        if not matches:
            raise ValueError('A previous live CID has no retained pin; cleanup refused')
        keep.add(matches[0])
    return {'keep': sorted(keep), 'delete': sorted(set(entries) - keep),
            'currentCid': current_cid, 'previousCids': previous, 'reason': 'current-and-previous-live-pins-kept'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inventory', required=True, type=Path)
    parser.add_argument('--previous-cids', required=True, type=Path)
    parser.add_argument('--current-key', required=True)
    parser.add_argument('--current-cid', required=True)
    args = parser.parse_args()
    for path in (args.inventory, args.previous_cids):
        if path.stat().st_size > 1024 * 1024:
            raise ValueError('Release metadata exceeds its bound')
    print(json.dumps(plan_versions(json.loads(args.inventory.read_text(encoding='utf-8')),
                                  args.current_key, args.current_cid,
                                  json.loads(args.previous_cids.read_text(encoding='utf-8'))), indent=2))
