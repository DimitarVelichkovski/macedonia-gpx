"""Check the public snapshot, build the static site and package its exact downloads."""
from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from import_trails import analyze_tracks, file_sha256, flatten_segments, parse_gpx

ROOT = Path(__file__).resolve().parents[1]
REQUIRED_FILES = ("metadata.json", "generated.json", "route.gpx", "route.geojson")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def validate_geometry(folder, tracks):
    slug = folder.name
    segments = flatten_segments(tracks)
    feature = read_json(folder / "route.geojson")
    geometry = feature["geometry"]
    if feature.get("type") != "Feature" or geometry["type"] not in ("LineString", "MultiLineString"):
        raise ValueError(f"{slug}: expected a line feature")
    coords = geometry["coordinates"]
    lines = [coords] if geometry["type"] == "LineString" else coords
    if len(lines) != len(segments):
        raise ValueError(f"{slug}: segment count differs between GPX and map")
    for segment, line in zip(segments, lines):
        if len(segment) < 2 or len(segment) != len(line):
            raise ValueError(f"{slug}: missing or mismatched track points")
        for (lat, lon, _), point in zip(segment, line):
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError(f"{slug}: invalid latitude or longitude")
            if len(point) < 2 or not all(math.isclose(a, b, abs_tol=1e-7, rel_tol=0)
                                        for a, b in zip((lon, lat), point)):
                raise ValueError(f"{slug}: GPX and map coordinates differ")


def validate_route(folder: Path) -> dict:
    slug = folder.name
    if not SLUG.fullmatch(slug) or folder.is_symlink() or not folder.is_dir():
        raise ValueError(f"Invalid route folder: {folder}")
    if {p.name for p in folder.iterdir()} != set(REQUIRED_FILES):
        raise ValueError(f"{slug}: expected only {', '.join(REQUIRED_FILES)}")
    if any(p.is_symlink() or not p.is_file() for p in folder.iterdir()):
        raise ValueError(f"{slug}: route files must be regular files")
    meta = read_json(folder / "metadata.json")
    if meta.get("slug") != slug or meta.get("status") != "published":
        raise ValueError(f"{slug}: wrong slug or unpublished route")
    if meta.get("review_notes") or meta.get("rights_confirmed", True) is not True:
        raise ValueError(f"{slug}: private notes or unconfirmed rights in public snapshot")
    generated = read_json(folder / "generated.json")
    if "source_file" in generated or "source" in meta:
        raise ValueError(f"{slug}: private source details in public snapshot")

    gpx = folder / "route.gpx"
    tracks = parse_gpx(gpx).tracks
    validate_geometry(folder, tracks)
    stats = analyze_tracks(tracks)
    if any(generated[key] != stats[key] for key in ("point_count", "distance_km")):
        raise ValueError(f"{slug}: GPX measurements disagree with generated data")
    return {"slug": slug, "name": meta["name"], "distance_km": stats["distance_km"],
            "verified_on": meta.get("verified_on"), "gpx_sha256": file_sha256(gpx)}


def make_manifest(trails: Path, version: str) -> dict:
    rows = [validate_route(folder) for folder in sorted(trails.iterdir())]
    if not rows or len({row["gpx_sha256"] for row in rows}) != len(rows):
        raise ValueError("Empty snapshot or duplicate GPX")
    return {"version": version, "trail_count": len(rows),
            "total_distance_km": round(sum(row["distance_km"] for row in rows), 2),
            "trails": rows}


def check_snapshot(snapshot: Path, version: str, *, trails: Path | None = None) -> dict:
    manifest = read_json(snapshot / "manifest.json")
    if make_manifest(trails or snapshot / "trails", version) != manifest:
        raise ValueError("Snapshot differs from manifest. Check the version, files and review history.")
    return manifest


def check_export(out: Path, snapshot: Path, slugs: set[str], base: str) -> None:
    if not (out / "index.html").is_file():
        raise ValueError("Missing home page")
    expected = {f"{slug}.{ext}" for slug in slugs for ext in ("geojson", "gpx")}
    actual = {str(p.relative_to(out / "trails")) for p in (out / "trails").rglob("*")
              if p.suffix.lower() in (".gpx", ".geojson")}
    pages = {p.parent.name for p in (out / "trails").glob("*/index.html")}
    if actual != expected or pages != slugs:
        raise ValueError("Unexpected or missing public trail files or pages")
    for slug in sorted(slugs):
        page = (out / "trails" / slug / "index.html").read_text(encoding="utf-8")
        if f'href="{base}/trails/{slug}.gpx"' not in page:
            raise ValueError(f"{slug}: wrong download link")
        for ext in ("gpx", "geojson"):
            if (out / "trails" / f"{slug}.{ext}").read_bytes() != (
                    snapshot / "trails" / slug / f"route.{ext}").read_bytes():
                raise ValueError(f"{slug}: exported {ext} differs from snapshot")


def package(snapshot: Path, manifest: dict, dest: Path) -> Path:
    dest.mkdir(parents=True, exist_ok=True)
    target = dest / f"macedonia-trails-v{manifest['version']}.zip"
    entries = {"manifest.json": snapshot / "manifest.json"}
    for trail in manifest["trails"]:
        slug = trail["slug"]
        for ext in ("gpx", "geojson"):
            entries[f"trails/{slug}.{ext}"] = snapshot / "trails" / slug / f"route.{ext}"
    with ZipFile(target, "w") as archive:
        for name, path in sorted(entries.items()):
            info = ZipInfo(name)  # Fixed timestamps and modes for reproducible archives.
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
    target.with_suffix(".zip.sha256").write_text(
        f"{file_sha256(target)}  {target.name}\n", encoding="ascii")
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate without building")
    parser.add_argument("--catalog-only", action="store_true", help="Prepare the public preview")
    args = parser.parse_args()
    snapshot = ROOT / "release-data"
    version = read_json(ROOT / "package.json")["version"]
    lock = read_json(ROOT / "package-lock.json")
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or version != lock["version"] or (
            version != lock["packages"][""]["version"]):
        raise ValueError("Invalid or inconsistent package versions")
    manifest = check_snapshot(snapshot, version)
    slugs = {row["slug"] for row in manifest["trails"]}
    print(f"v{version}: {len(slugs)} trails, {manifest['total_distance_km']} km", flush=True)
    if args.check:
        return
    catalog = "release-data/catalog.json"
    subprocess.run([sys.executable, "scripts/build_catalog.py", "--trails", "release-data/trails",
                    "--output", catalog, "--published-only", "--clean-public"], cwd=ROOT, check=True)
    rows = read_json(ROOT / catalog)
    if len(rows) != len(slugs) or {row["slug"] for row in rows} != slugs:
        raise ValueError("Catalog skipped routes. Check for duplicate geometry.")
    if args.catalog_only:
        return
    subprocess.run(["npm.cmd" if os.name == "nt" else "npm", "run", "build"], cwd=ROOT,
                   env={**os.environ, "TRAIL_CATALOG_PATH": catalog}, check=True)
    check_export(ROOT / "out", snapshot, slugs, "/macedonia-gpx" if os.getenv("GITHUB_ACTIONS") else "")
    print(f"Verified export. Archive: {package(snapshot, manifest, ROOT / 'dist')}")


if __name__ == "__main__":
    main()
