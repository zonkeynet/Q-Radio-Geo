#!/usr/bin/env python3
"""Verify a successful media-refresh artifact, then copy its exact allowlisted files.

Only local files are read here. The workflow separately verifies the GitHub run
identity, conclusion, PR head/base and artifact provenance before calling this.
"""
import gzip
import hashlib
import json
import re
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

FILES = {
    "data/stations.json", "data/places.json", "data/countries.json",
    "data/summary.json", "data/tv.json", "db/qp1ng.sqlite.gz",
    "sw-manifest.json", "sw.js", "index.html",
}
MAX_SQLITE_BYTES = 256 * 1024 * 1024

def require(condition, message):
    if not condition:
        raise ValueError(message)

def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def validate_payload(root):
    paths = list(root.rglob("*"))
    require(not any(p.is_symlink() for p in paths), "symlink in artifact")
    require(all(p.is_file() or p.is_dir() for p in paths), "special file in artifact")
    found = {p.relative_to(root).as_posix() for p in paths if p.is_file()}
    require(found == FILES | {"SHA256SUMS"}, "unexpected/missing artifact files")
    checksums = {}
    for line in (root / "SHA256SUMS").read_text(encoding="ascii").splitlines():
        m = re.fullmatch(r"([0-9a-f]{64}) [ *](.+)", line)
        require(m is not None, "malformed checksum line")
        digest, name = m.groups()
        require(name in FILES and name not in checksums, "unexpected/duplicate checksum path")
        checksums[name] = digest
    require(checksums.keys() == FILES, "incomplete checksum set")
    for name, digest in checksums.items():
        require(sha256(root / name) == digest, f"checksum mismatch: {name}")

    def read(name):
        return json.loads((root / "data" / (name + ".json")).read_text(encoding="utf-8"))

    summary, places, countries, tv, payload = (read(n) for n in ("summary", "places", "countries", "tv", "stations"))
    require(payload.get("schema_version") == 2 and payload.get("payload_kind") == "radio_stations", "unsupported stations schema")
    require(payload.get("generated_at") == summary.get("generated_at") and bool(summary.get("generated_at")), "mixed catalog versions")
    fields, columns, values = (payload[k] for k in ("fields", "columns", "values"))
    require(fields == ["id","place_id","title","stream_url","homepage","codec","bitrate","hls"], "unexpected station fields")
    n = payload["count"]
    require(isinstance(n, int) and n >= 30000 and n == summary["stations"], "incomplete stations")
    require(len(columns) == len(fields) and all(len(c) == n for c in columns), "invalid column lengths")
    require(len(places) == summary["places"] and len(countries) == summary["countries"], "metadata count mismatch")
    ids = set(columns[0])
    require(len(ids) == n and all(isinstance(s, str) and re.fullmatch(r"[0-9a-f]{12,32}", s) for s in ids), "invalid or duplicate station IDs")
    point_ids = {p["id"] for p in places}
    require(len(point_ids) == len(places), "duplicate place IDs")
    counts = {}
    expected = {}
    for sid, place_index, title, url in zip(*columns[:4]):
        require(isinstance(place_index, int) and 0 <= place_index < len(values["place_id"]), "invalid place table index")
        place = values["place_id"][place_index]
        require(place in point_ids and isinstance(title, str) and title.strip() and isinstance(url, str) and url.startswith("https://"), "invalid station")
        counts[place] = counts.get(place, 0) + 1
        expected[sid] = (place, title, url)
    require(all(counts.get(p["id"], 0) == p["count"] for p in places), "place counts mismatch")
    by_country = {}
    for p in places:
        by_country[p["country"]] = by_country.get(p["country"], 0) + p["count"]
    require(len(by_country) == len(countries) and all(by_country.get(c["country"]) == c["stations_count"] for c in countries), "country counts mismatch")
    require(bool(tv.get("channels")), "empty TV catalog")
    for source, target in summary.get("station_aliases", {}).items():
        require(source not in ids and target in ids, "invalid alias target")

    with tempfile.TemporaryDirectory() as tmp:
        dbpath = Path(tmp) / "radio.sqlite"
        with gzip.open(root / "db/qp1ng.sqlite.gz", "rb") as src, dbpath.open("wb") as dst:
            total = 0
            while chunk := src.read(1024 * 1024):
                total += len(chunk)
                require(total <= MAX_SQLITE_BYTES, "SQLite exceeds safety limit")
                dst.write(chunk)
        with sqlite3.connect(dbpath.as_uri() + "?mode=ro", uri=True) as db:
            require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "SQLite integrity failure")
            actual = {sid: (p, t, u) for sid, p, t, u in db.execute("SELECT id,place_id,title,stream_url FROM radio_stations")}
            require(actual == expected, "SQLite and JSON stations differ")
            require(db.execute("SELECT COUNT(*) FROM radio_places").fetchone()[0] == len(places), "SQLite places differ")
            require(db.execute("SELECT COUNT(*) FROM radio_stations s LEFT JOIN radio_places p ON s.place_id=p.id WHERE p.id IS NULL").fetchone()[0] == 0, "orphan SQLite station")
    return n

def main():
    if len(sys.argv) != 3:
        raise SystemExit("Usage: stage_media.py ARTIFACT_DIR CHECKOUT_DIR")
    root, dest = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
    n = validate_payload(root)
    require((dest / ".git").exists(), "destination is not a git checkout")
    for name in sorted(FILES):
        target = dest / name
        require(target.is_file() and not target.is_symlink() and target.resolve().is_relative_to(dest), f"unsafe destination: {name}")
    for name in sorted(FILES):
        shutil.copyfile(root / name, dest / name)
    print(f"Verified and staged {n} station records; nine exact artifact files.")

if __name__ == "__main__":
    main()
