#!/usr/bin/env python3
"""Create a reproducible, public-safe snapshot containing approved trails only."""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


ROOT = Path(__file__).resolve().parents[1]
REQUIRED_FILES = ("metadata.json", "generated.json", "route.gpx", "route.geojson")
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


def main() -> int:
    parser = argparse.ArgumentParser(description="Snapshot approved trails for a public release.")
    parser.add_argument("--trails", type=Path, default=ROOT / "data" / "trails")
    parser.add_argument("--release", type=Path, default=ROOT / "release-data" / "trails")
    args = parser.parse_args()
    args.release.mkdir(parents=True, exist_ok=True)

    approved: list[tuple[Path, dict, dict]] = []
    for folder in sorted(args.trails.iterdir()):
        metadata_path = folder / "metadata.json"
        generated_path = folder / "generated.json"
        if not metadata_path.exists() or not generated_path.exists():
            continue
        metadata = json.loads(metadata_path.read_text(encoding="utf-8-sig"))
        if metadata.get("status") != "published":
            continue
        missing_files = [name for name in REQUIRED_FILES if not (folder / name).exists()]
        if missing_files:
            raise SystemExit(f"Cannot release {folder.name}: missing {', '.join(missing_files)}")
        if not metadata.get("rights_confirmed"):
            raise SystemExit(f"Cannot release {folder.name}: publication rights are not confirmed")
        generated = json.loads(generated_path.read_text(encoding="utf-8-sig"))
        approved.append((folder, metadata, generated))

    approved_slugs = {metadata["slug"] for _, metadata, _ in approved}
    for existing in args.release.iterdir():
        if existing.is_dir() and existing.name not in approved_slugs:
            shutil.rmtree(existing)

    manifest_trails = []
    for folder, metadata, generated in approved:
        destination = args.release / metadata["slug"]
        destination.mkdir(parents=True, exist_ok=True)
        release_metadata = {
            field: metadata.get(field)
            for field in PUBLIC_METADATA_FIELDS
        }
        release_metadata["review_notes"] = ""
        release_metadata["sources"] = public_sources(metadata.get("sources") or [])
        release_generated = {
            field: generated.get(field)
            for field in PUBLIC_GENERATED_FIELDS
            if field in generated
        }
        (destination / "metadata.json").write_text(
            json.dumps(release_metadata, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        (destination / "generated.json").write_text(
            json.dumps(release_generated, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        shutil.copy2(folder / "route.gpx", destination / "route.gpx")
        shutil.copy2(folder / "route.geojson", destination / "route.geojson")
        manifest_trails.append({
            "slug": metadata["slug"],
            "name": metadata["name"],
            "distance_km": generated.get("distance_km", 0),
            "verified_on": metadata.get("verified_on"),
        })

    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    manifest = {
        "version": package["version"],
        "trail_count": len(manifest_trails),
        "total_distance_km": round(sum(trail["distance_km"] for trail in manifest_trails), 2),
        "trails": manifest_trails,
    }
    manifest_path = args.release.parent / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Release {manifest['version']}: {manifest['trail_count']} approved trails, {manifest['total_distance_km']} km")
    print(f"Snapshot: {args.release}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
