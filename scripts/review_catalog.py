#!/usr/bin/env python3
"""Human-friendly editor and approval workflow for the local trail catalog."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urlparse


ROOT = Path(__file__).resolve().parents[1]
TRAILS = ROOT / "data" / "trails"
PHYSICAL_LEVELS = ("easy", "moderate", "hard", "very_hard", "unknown")
TECHNICAL_LEVELS = ("T1", "T2", "T3", "T4", "T5", "T6", "unknown")
SEASONS = ("spring", "summer", "autumn", "winter")
AUTO_SOURCE_PREFIXES = (
    "openstreetmap route start",
    "opentopomap route start",
    "openstreetmap reverse-geocoded feature",
    "wikipedia:",
    "manual web research search",
)

for stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8")


def load_records() -> list[tuple[Path, dict, dict]]:
    records = []
    for folder in sorted(TRAILS.iterdir()):
        metadata_path = folder / "metadata.json"
        generated_path = folder / "generated.json"
        if not metadata_path.exists() or not generated_path.exists():
            continue
        metadata = json.loads(metadata_path.read_text(encoding="utf-8-sig"))
        generated = json.loads(generated_path.read_text(encoding="utf-8-sig"))
        records.append((folder, metadata, generated))
    return sorted(records, key=lambda record: (record[1].get("status") == "published", record[1].get("name", "").casefold()))


def find_record(slug: str) -> tuple[Path, dict, dict]:
    for record in load_records():
        if record[1].get("slug") == slug:
            return record
    raise SystemExit(f"Unknown trail slug: {slug}\nRun: python scripts/review_catalog.py list")


def missing_fields(metadata: dict) -> list[str]:
    missing = []
    for field in ("name", "region", "mountain", "description", "water", "access", "parking", "markings"):
        if not str(metadata.get(field, "")).strip():
            missing.append(field)
    if metadata.get("physical_difficulty") == "unknown":
        missing.append("physical difficulty")
    if metadata.get("technical_difficulty") == "unknown":
        missing.append("technical difficulty")
    if not metadata.get("rights_confirmed"):
        missing.append("publication rights")
    return missing


def list_trails(status: str) -> None:
    records = [record for record in load_records() if status == "all" or record[1].get("status") == status]
    print(f"\n{'#':>3}  {'STATUS':<12} {'MISSING':>7}  {'DISTANCE':>9}  TRAIL")
    print("-" * 86)
    for index, (_, metadata, generated) in enumerate(records, 1):
        state = "REVIEWED" if metadata.get("status") == "published" else "ARCHIVED" if metadata.get("status") == "archived" else "TO REVIEW"
        print(f"{index:>3}  {state:<12} {len(missing_fields(metadata)):>7}  {generated.get('distance_km', 0):>7} km  {metadata.get('name')}  [{metadata.get('slug')}]")
    print(f"\n{len(records)} trail(s). Use the slug in brackets with the edit or approve command.\n")


def show(metadata: dict, generated: dict) -> None:
    print("\n" + "=" * 72)
    print(f"{metadata.get('name')}  [{metadata.get('slug')}]")
    print("=" * 72)
    print(f"Status:       {metadata.get('status')}")
    print(f"Region:       {metadata.get('region') or '—'}")
    print(f"Mountain:     {metadata.get('mountain') or '—'}")
    print(f"Distance:     {generated.get('distance_km')} km")
    print(f"Ascent:       {generated.get('ascent_m')} m")
    print(f"Route type:   {generated.get('route_type_suggestion')}")
    print(f"Physical:     {metadata.get('physical_difficulty')}")
    print(f"Technical:    {metadata.get('technical_difficulty')}")
    print(f"Rights:       {'confirmed' if metadata.get('rights_confirmed') else 'NOT CONFIRMED'}")
    missing = missing_fields(metadata)
    print(f"Approval:     {'ready' if not missing else 'needs ' + ', '.join(missing)}")
    print(f"Description:  {metadata.get('description') or '—'}")
    print(f"Water:        {metadata.get('water') or '—'}")
    print(f"Access:       {metadata.get('access') or '—'}")
    print(f"Parking:      {metadata.get('parking') or '—'}")
    print(f"Markings:     {metadata.get('markings') or '—'}")
    print(f"Hazards:      {', '.join(metadata.get('hazards') or []) or '—'}")
    print(f"Seasons:      {', '.join(metadata.get('recommended_seasons') or []) or '—'}")
    real_sources = trail_specific_sources(metadata.get("sources") or [])
    print("Sources:")
    if real_sources:
        for source in real_sources:
            print(f"  - {source['label']}: {source['url']}")
    else:
        print("  — no trail-specific source")
    print()


def prompt(label: str, current: str) -> str:
    value = input(f"{label}\n  Current: {current or '—'}\n  New value (Enter keeps current): ").strip()
    return value or current


def prompt_choice(label: str, current: str, choices: tuple[str, ...]) -> str:
    while True:
        value = input(f"{label} [{'/'.join(choices)}]\n  Current: {current}\n  New value (Enter keeps current): ").strip()
        if not value:
            return current
        if value in choices:
            return value
        print("  Please enter one of the displayed values.")


def prompt_list(label: str, current: list[str], allowed: tuple[str, ...] | None = None) -> list[str]:
    while True:
        value = input(f"{label} (comma separated)\n  Current: {', '.join(current) or '—'}\n  New value (Enter keeps current): ").strip()
        if not value:
            return current
        result = [part.strip() for part in value.split(",") if part.strip()]
        invalid = [part for part in result if allowed and part not in allowed]
        if not invalid:
            return result
        print(f"  Invalid values: {', '.join(invalid)}. Allowed: {', '.join(allowed or ())}")


def yes_no(question: str, default: bool = False) -> bool:
    suffix = "[Y/n]" if default else "[y/N]"
    value = input(f"{question} {suffix} ").strip().lower()
    if not value:
        return default
    return value in {"y", "yes"}


def trail_specific_sources(sources: list[dict]) -> list[dict]:
    return [
        source for source in sources
        if source.get("label") and source.get("url")
        and not source["label"].strip().lower().startswith(AUTO_SOURCE_PREFIXES)
    ]


def edit_sources(current: list[dict]) -> list[dict]:
    current = trail_specific_sources(current)
    if not yes_no("Edit trail-specific sources?", False):
        return current
    print("Enter sources that actually describe this trail. Leave label blank when finished.")
    sources = []
    while True:
        label = input("  Source label: ").strip()
        if not label:
            break
        url = input("  Source URL: ").strip()
        parsed = urlparse(url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            print("  That is not a valid http(s) URL; source skipped.")
            continue
        sources.append({"label": label, "url": url})
    return sources


def save(folder: Path, metadata: dict) -> None:
    (folder / "metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "build_catalog.py")],
        cwd=ROOT,
        check=True,
    )


def edit_trail(slug: str) -> None:
    folder, metadata, generated = find_record(slug)
    show(metadata, generated)
    print("Enter changes below. Press Enter to keep any existing value.\n")
    metadata["name"] = prompt("Public trail name", metadata.get("name", ""))
    metadata["region"] = prompt("Region", metadata.get("region", ""))
    metadata["mountain"] = prompt("Mountain", metadata.get("mountain", ""))
    metadata["description"] = prompt("Description", metadata.get("description", ""))
    metadata["physical_difficulty"] = prompt_choice("Physical difficulty", metadata.get("physical_difficulty", "unknown"), PHYSICAL_LEVELS)
    metadata["technical_difficulty"] = prompt_choice("Technical difficulty", metadata.get("technical_difficulty", "unknown"), TECHNICAL_LEVELS)
    metadata["water"] = prompt("Water information", metadata.get("water", ""))
    metadata["access"] = prompt("Access information", metadata.get("access", ""))
    metadata["parking"] = prompt("Parking information", metadata.get("parking", ""))
    metadata["markings"] = prompt("Trail markings", metadata.get("markings", ""))
    metadata["hazards"] = prompt_list("Hazards", metadata.get("hazards") or [])
    metadata["recommended_seasons"] = prompt_list("Recommended seasons", metadata.get("recommended_seasons") or [], SEASONS)
    metadata["review_notes"] = prompt("Private review notes", metadata.get("review_notes", ""))
    metadata["sources"] = edit_sources(metadata.get("sources") or [])
    if not metadata.get("rights_confirmed"):
        metadata["rights_confirmed"] = yes_no("Do you confirm that this GPX may be published?", False)
    save(folder, metadata)
    print(f"\nSaved {metadata['name']} and rebuilt the local catalog.")
    if yes_no("Approve and publish this trail now?", False):
        approve_trail(slug)


def approve_trail(slug: str) -> None:
    folder, metadata, generated = find_record(slug)
    show(metadata, generated)
    missing = missing_fields(metadata)
    if missing:
        raise SystemExit("Cannot approve yet. Complete: " + ", ".join(missing) + f"\nRun: python scripts/review_catalog.py edit {slug}")
    if not yes_no("Approve this trail for the public catalog?", False):
        print("Approval cancelled.")
        return
    metadata["status"] = "published"
    metadata["verified_on"] = date.today().isoformat()
    save(folder, metadata)
    print(f"Approved {metadata['name']} on {metadata['verified_on']}. The catalog has been rebuilt.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Review and approve Macedonia Trails metadata.")
    subparsers = parser.add_subparsers(dest="command", required=True)
    list_parser = subparsers.add_parser("list", help="Show the human review queue")
    list_parser.add_argument("--status", choices=("all", "needs_review", "published", "archived"), default="needs_review")
    for command in ("show", "edit", "approve"):
        command_parser = subparsers.add_parser(command)
        command_parser.add_argument("slug")
    args = parser.parse_args()

    if args.command == "list":
        list_trails(args.status)
    elif args.command == "show":
        _, metadata, generated = find_record(args.slug)
        show(metadata, generated)
    elif args.command == "edit":
        edit_trail(args.slug)
    elif args.command == "approve":
        approve_trail(args.slug)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
