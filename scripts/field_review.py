"""Private, explicit verification of individual saved fields at the local desk."""
from __future__ import annotations

import hashlib
import json
from datetime import date
from pathlib import Path

from trail_pilot import FIELDS as PILOT_FIELDS, digest as file_digest

FIELDS = sorted(PILOT_FIELDS)


def route_digest(folder: Path) -> str:
    paths = [folder / name for name in ("route.geojson", "route.gpx", "generated.json")]
    return file_digest(path for path in paths if path.is_file())


def digest(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def has_value(value) -> bool:
    if isinstance(value, list):
        return any(has_value(item) for item in value)
    return isinstance(value, str) and value.strip().casefold() not in {"", "unknown"}


def reviews(folder: Path, metadata: dict) -> dict:
    path = folder / "field-review.json"
    if not path.is_file():
        return {}
    records = json.loads(path.read_text(encoding="utf-8"))
    current = route_digest(folder)
    return {
        field: record for field, record in records.items()
        if field in FIELDS and has_value(metadata.get(field))
        and record["value"] == metadata[field] and record["route"] == current
    }


def save_reviews(folder: Path, records: dict) -> None:
    path = folder / "field-review.json"
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


def review_field(folder: Path, metadata: dict, pilot: dict, action: str, field: str, evidence: str) -> None:
    if field not in FIELDS or metadata["status"] != "needs_review":
        raise ValueError("Select a field on a draft trail.")
    records = reviews(folder, metadata)
    if action == "unverify":
        records.pop(field, None)
    elif action == "verify":
        if not has_value(metadata.get(field)):
            raise ValueError("Save a value before verifying this field.")
        if not isinstance(evidence, str) or not evidence.strip():
            raise ValueError("Enter the source or observation supporting verification.")
        # A manually corrected value need not agree with the generator's sources.
        matched = pilot.get("fields", {}).get(field) == metadata[field]
        records[field] = {
            "value": metadata[field],
            "route": route_digest(folder),
            "verified_on": date.today().isoformat(),
            "evidence": evidence.strip(),
            "references": pilot.get("sources", {}).get(field, []) if matched else [],
            "claim": pilot.get("claim_evidence", {}).get(field, {}) if matched else {},
            "uncertainty": pilot.get("uncertainty", {}).get(field, "") if matched else "",
        }
    else:
        raise ValueError("Unknown field action.")
    save_reviews(folder, records)
