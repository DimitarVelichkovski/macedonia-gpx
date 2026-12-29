#!/usr/bin/env python3
"""Build the website catalog and public route assets from a validated release snapshot."""
from __future__ import annotations
import argparse, hashlib, json, shutil
from pathlib import Path

AUTO_DISCOVERY_LABELS = (
    "openstreetmap route start",
    "opentopomap route start",
    "openstreetmap reverse-geocoded feature",
    "wikipedia:",
    "manual web research search",
)

def trail_specific_sources(sources: list[dict]) -> list[dict]:
    """Keep evidence pages while hiding automatically generated discovery links."""
    return [
        source
        for source in sources
        if source.get("url")
        and source.get("label")
        and not source["label"].strip().lower().startswith(AUTO_DISCOVERY_LABELS)
    ]

def geometry_preview_path(geometry: dict | None, width: int = 220, height: int = 126) -> str:
    """Convert real route geometry into a compact, consistently framed SVG path."""
    if not geometry:
        return ""
    coordinates = geometry.get("coordinates") or []
    lines = [coordinates] if geometry.get("type") == "LineString" else coordinates
    lines = [line for line in lines if len(line) > 1]
    if not lines:
        return ""

    points = [point for line in lines for point in line]
    min_x = min(point[0] for point in points)
    max_x = max(point[0] for point in points)
    min_y = min(point[1] for point in points)
    max_y = max(point[1] for point in points)
    span_x = max(max_x - min_x, 1e-9)
    span_y = max(max_y - min_y, 1e-9)
    padding = 12
    scale = min((width - 2 * padding) / span_x, (height - 2 * padding) / span_y)
    drawn_width = span_x * scale
    drawn_height = span_y * scale
    offset_x = (width - drawn_width) / 2
    offset_y = (height - drawn_height) / 2

    paths = []
    for line in lines:
        step = max(1, len(line) // 240)
        sampled = line[::step]
        if sampled[-1] != line[-1]:
            sampled.append(line[-1])
        commands = []
        for index, point in enumerate(sampled):
            x = offset_x + (point[0] - min_x) * scale
            y = height - (offset_y + (point[1] - min_y) * scale)
            commands.append(f"{'M' if index == 0 else 'L'}{x:.1f},{y:.1f}")
        paths.append(" ".join(commands))
    return " ".join(paths)

def overview_lines(geometry: dict) -> list:
    """Sample the national overview while retaining endpoints, segments and bounds."""
    coords = geometry["coordinates"]
    lines = [coords] if geometry["type"] == "LineString" else coords
    result = []
    for line in lines:
        if len(line) < 2:
            continue
        keep = set(range(0, len(line), (len(line) + 119) // 120))
        keep.add(len(line) - 1)
        for axis in (0, 1):
            for extreme in (min, max):
                keep.add(extreme(range(len(line)), key=lambda i: line[i][axis]))
        # Leaflet expects latitude first. Omit elevation and all source properties.
        result.append([[line[i][1], line[i][0]] for i in sorted(keep)])
    return result


def main() -> int:
    parser=argparse.ArgumentParser(); parser.add_argument("--trails",type=Path,default=Path("data/trails")); parser.add_argument("--output",type=Path,default=Path("data/catalog.json")); parser.add_argument("--public",type=Path,default=Path("public/trails")); parser.add_argument("--published-only",action="store_true"); parser.add_argument("--clean-public",action="store_true"); args=parser.parse_args()
    from release import check_snapshot
    manifest = args.trails.parent / "manifest.json"
    if not args.published_only or not manifest.is_file():
        parser.error("Use a validated release snapshot with --published-only")
    check_snapshot(args.trails.parent, json.loads(manifest.read_text())["version"], trails=args.trails)
    if args.clean_public and args.public.exists():
        for pattern in ("*.gpx", "*.geojson"):
            for stale in args.public.glob(pattern):
                stale.unlink()
    overview = []
    catalog=[]; seen_geometry=set(); args.public.mkdir(parents=True,exist_ok=True)
    folders=sorted((path for path in args.trails.iterdir() if path.is_dir()),key=lambda p: (json.loads((p/"metadata.json").read_text(encoding="utf-8-sig")).get("status") != "published",p.name) if (p/"metadata.json").exists() else (True,p.name))
    for folder in folders:
        metadata_path=folder/"metadata.json"; generated_path=folder/"generated.json"
        if not metadata_path.exists() or not generated_path.exists(): continue
        metadata=json.loads(metadata_path.read_text(encoding="utf-8-sig")); generated=json.loads(generated_path.read_text(encoding="utf-8-sig"))
        if metadata.get("status") not in {"published","verified","needs_review"}: continue
        if args.published_only and metadata.get("status") != "published": continue
        geometry_path=folder/"route.geojson"
        if geometry_path.exists():
            geometry=json.loads(geometry_path.read_text(encoding="utf-8-sig")).get("geometry")
            fingerprint=hashlib.sha256(json.dumps(geometry,sort_keys=True,separators=(",",":")).encode()).hexdigest()
            if fingerprint in seen_geometry: continue
            seen_geometry.add(fingerprint)
            if metadata["status"] == "published":
                lines = overview_lines(geometry)
                if lines:
                    overview.append({"name": metadata["name"], "lines": lines})
        item={**metadata,**{key:generated.get(key) for key in ("distance_km","ascent_m","descent_m","elevation_min_m","elevation_max_m","finish_gap_m","route_type_suggestion","estimated_duration_hours","physical_difficulty_suggestion","warnings")}}
        item["sources"] = trail_specific_sources(metadata.get("sources") or [])
        item["map_preview_path"] = geometry_preview_path(geometry if geometry_path.exists() else None)
        item["elevationPending"]=item.get("elevation_min_m") is None or any("elevation" in str(w).lower() for w in item.get("warnings") or [])
        catalog.append(item)
        for source_name,suffix in (("route.geojson","geojson"),("route.gpx","gpx")):
            source=folder/source_name
            if source.exists(): shutil.copy2(source,args.public/f"{metadata['slug']}.{suffix}")
    write_catalog(args.output, args.public, catalog, overview)
    print(f"Catalog: {len(catalog)} trails -> {args.output}"); return 0


def write_catalog(output: Path, public: Path, catalog: list, overview: list) -> None:
    (public / "overview.json").write_text(
        json.dumps(overview, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

if __name__=="__main__": raise SystemExit(main())
