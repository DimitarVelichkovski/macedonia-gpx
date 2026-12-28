#!/usr/bin/env python3
"""Create a reproducible, public-safe snapshot containing approved trails only."""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from release import REQUIRED_FILES, ROOT, SLUG, check_snapshot, make_manifest, read_json
from review_gui import missing_fields

PUBLIC_GENERATED_FIELDS = (
    "point_count", "track_count", "segment_count", "distance_km", "ascent_m",
    "descent_m", "elevation_min_m", "elevation_max_m",
    "average_ascent_grade_percent", "estimated_duration_hours",
    "estimated_duration_range_hours", "physical_difficulty_suggestion", "start",
    "midpoint", "finish", "finish_gap_m", "route_type_suggestion", "warnings",
)
AUTO_SOURCE_PREFIXES = (
    "openstreetmap route start", "opentopomap route start",
    "openstreetmap reverse-geocoded feature", "wikipedia:",
    "manual web research search",
)
PUBLIC_METADATA_FIELDS = (
    "slug", "name", "status", "region", "mountain", "description",
    "physical_difficulty", "technical_difficulty", "water", "access",
    "parking", "markings", "hazards", "recommended_seasons", "verified_on",
)


def clean_url(url: str) -> str:
    """Remove campaign tracking while preserving the evidence-page URL."""
    parts = urlsplit(url)
    query = [
        (key, value)
        for key, value in parse_qsl(parts.query, keep_blank_values=True)
        if not key.lower().startswith("utm_") and key.lower() != "visitor-id"
    ]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def public_sources(sources: list[dict]) -> list[dict]:
    return [
        {"label": source["label"], "url": clean_url(source["url"])}
        for source in sources
        if source.get("label") and source.get("url")
        and not str(source["label"]).strip().lower().startswith(AUTO_SOURCE_PREFIXES)
    ]


def snapshot(trails: Path, release: Path, version: str, replace: bool = False) -> dict:
    """Stage all changes and validate before replacing any public files."""
    trails, release = trails.resolve(), release.resolve()
    if trails == release or trails in release.parents or release in trails.parents:
        raise ValueError("Review and release folders must be separate")
    if not trails.is_dir():
        raise ValueError("No local review library. Build from release-data with npm run release.")
    approved = []
    for folder in sorted(trails.iterdir()):
        path = folder / "metadata.json"
        if not path.is_file():
            continue
        metadata = read_json(path)
        if metadata.get("status") != "published":
            continue
        if folder.is_symlink() or not SLUG.fullmatch(folder.name) or metadata.get("slug") != folder.name:
            raise ValueError(f"Invalid public slug: {folder.name}")
        for name in REQUIRED_FILES:
            if (folder / name).is_symlink() or not (folder / name).is_file():
                raise ValueError(f"{folder.name}: missing or unsafe {name}")
        if metadata.get("rights_confirmed") is not True:
            raise ValueError(f"{folder.name}: publication rights are not confirmed")
        missing = missing_fields(metadata)
        if missing:
            raise ValueError(f"{folder.name}: missing {', '.join(missing)}")
        approved.append((folder, metadata, read_json(folder / "generated.json")))

    if not approved:
        raise ValueError("No approved local trails. The existing release is unchanged.")
    release.parent.mkdir(parents=True, exist_ok=True)
    manifest_path = release.parent / "manifest.json"
    with TemporaryDirectory(dir=release.parent) as work:
        staging = Path(work) / "trails"
        staging.mkdir()
        if not replace and (manifest_path.exists() or release.exists() and any(release.iterdir())):
            previous = read_json(manifest_path)
            check_snapshot(release.parent, previous["version"], trails=release)
            shutil.copytree(release, staging, dirs_exist_ok=True)
        for folder, metadata, generated in approved:
            destination = staging / folder.name
            destination.mkdir(exist_ok=True)
            release_metadata = {key: metadata.get(key) for key in PUBLIC_METADATA_FIELDS}
            release_metadata["review_notes"] = ""
            release_metadata["sources"] = public_sources(metadata.get("sources") or [])
            release_generated = {key: generated[key] for key in PUBLIC_GENERATED_FIELDS if key in generated}
            for name, data in (("metadata.json", release_metadata), ("generated.json", release_generated)):
                (destination / name).write_text(
                    json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            for name in ("route.gpx", "route.geojson"):
                shutil.copy2(folder / name, destination / name)

        manifest = make_manifest(staging, version)
        staged_manifest = Path(work) / "manifest.json"
        staged_manifest.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        backup = Path(work) / "previous"
        if release.exists():
            release.rename(backup)
        try:
            staging.rename(release)
            staged_manifest.replace(manifest_path)
        except BaseException:
            if release.exists():
                release.rename(staging)
            if backup.exists():
                backup.rename(release)
            raise
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Merge approved local trails into the release snapshot.")
    parser.add_argument("--trails", type=Path, default=ROOT / "data" / "trails")
    parser.add_argument("--release", type=Path, default=ROOT / "release-data" / "trails")
    parser.add_argument("--replace", action="store_true",
                        help="Replace the full snapshot. Omitted or archived routes will be removed.")
    args = parser.parse_args()
    try:
        manifest = snapshot(args.trails, args.release, read_json(ROOT / "package.json")["version"], args.replace)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    print(f"Release {manifest['version']}: {manifest['trail_count']} trails, {manifest['total_distance_km']} km")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
