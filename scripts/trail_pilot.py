"""Offline suggestions. Never modify the review library or publish a trail."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

from source_inventory import inventory

DATA = Path(__file__).resolve().parents[1] / "data"
STORE = Path.home() / ".local/share/macedonia-gpx-agent/pilot"
FIELDS = set(
    "name description region municipality national_park nearest_settlement mountain "
    "physical_difficulty technical_difficulty water parking access nearby_huts hazards elevation_profile "
    "recommended_seasons markings winter_conditions duplicates".split()
)


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, value):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as tmp:
        json.dump(value, tmp, ensure_ascii=False, indent=2, allow_nan=False)
    os.replace(tmp.name, path)


def digest(paths):
    result = hashlib.sha256()
    for path in paths:
        result.update(hashlib.sha256(path.read_bytes()).digest())
    return result.hexdigest()


def folder_for(data, slug):
    if not re.fullmatch(r"[a-z0-9-]+", slug):
        raise ValueError("Invalid trail ID")
    folder = Path(data).resolve() / "trails" / slug
    if folder.resolve() != folder:
        raise ValueError("Symlinked trail path")
    return folder


def identity(folder):
    return [str(folder), digest(folder / name for name in ("route.geojson", "route.gpx"))]


def load_result(slug, data=DATA):
    folder = folder_for(data, slug)
    path = STORE / (slug + ".json")
    if not path.exists() or not (folder / "route.geojson").exists() or not (folder / "route.gpx").exists():
        return None
    result = read(path)
    return result if result["identity"] == identity(folder) else None


def choose(data, folders):
    """Stratify from existing midpoint summaries, before processing any full tracks."""
    from shapely.geometry import shape, Point

    regions = {
        ref: shape(coord) for kind, _, coord, ref in read(data / "cache/geo-index.json") if kind == "region"
    }
    selected = {}
    extras = []
    for folder in folders:
        g = read(folder / "generated.json")
        point = Point(g["midpoint"]["lon"], g["midpoint"]["lat"])
        code = next((k for k, area in regions.items() if area.covers(point)), None)
        if code and code not in selected:
            selected[code] = folder
        else:
            extras.append((folder, g))
    sample = list(selected.values())
    for criterion in (
        lambda g: any("elevation" in w.lower() for w in g["warnings"]),
        lambda g: g["route_type_suggestion"] == "loop",
        lambda g: True,
    ):
        for folder, g in extras:
            if len(sample) >= 10:
                break
            if folder not in sample and criterion(g):
                sample.append(folder)
                break
    return (sample + [f for f in folders if f not in sample])[:10]


def compute(folder, index, previous):
    from draft_routes import draft

    metadata = read(folder / "metadata.json")
    if metadata.get("status") != "needs_review":
        raise ValueError("Only pending drafts can be researched")
    original_path = folder / "original-draft.json"
    original = read(original_path) if original_path.exists() else metadata
    result = draft(folder, index, original)
    if result["elevation_profile"]:
        result["fields"]["elevation_profile"] = "\n".join(
            f"{km:g} km, {metres} m" for km, metres in result["elevation_profile"]
        )
        result["sources"]["elevation_profile"] = ["Recorded GPX elevations"]
        result["uncertainty"][
            "elevation_profile"
        ] = "Sampled points. Approximate projected distances exclude recording gaps."
    result["inventory"] = inventory(metadata, original)
    if previous:
        for key in ("original_name", "original_sources", "source"):
            result["inventory"][key] = previous["inventory"][key]
    result["identity"] = identity(folder)
    extra = folder / "research-evidence.json"
    claims = {}
    if extra.is_file():
        for field, entry in read(extra).items():
            if not isinstance(entry, dict):
                continue
            claims[field] = {
                key: entry.get(key)
                for key in ("url", "date", "license", "permission_evidence", "attribution")
            }
            if field not in {"hazards", "recommended_seasons", "markings", "winter_conditions", "access"}:
                continue
            value = entry.get("value")
            url = entry.get("url", "")
            if not value or not isinstance(url, str) or not re.fullmatch(r"https?://[^\s]+", url):
                continue
            if field in {"hazards", "recommended_seasons"}:
                if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                    continue
                if field == "recommended_seasons" and set(value) - {"spring", "summer", "autumn", "winter"}:
                    continue
            elif not isinstance(value, str):
                continue
            result["fields"][field] = value
            result["sources"][field] = [url]
            result["uncertainty"][field] = "Private citation. Verify currency and scope."
    result["claim_evidence"] = claims
    for field, refs in result["sources"].items():
        evidence = claims.get(field, {})
        if evidence.get("url") in refs:
            evidence_date = evidence.get("date")
        else:
            evidence_date = None
        result["uncertainty"].setdefault(field, "Incomplete match. Verify with local evidence.")
        result["uncertainty"][field] += f" Evidence date {evidence_date or 'unknown'}."
    return result


def compare_set(folders):
    from route_overlap import compare

    cache = STORE / "_comparisons.json"
    key = digest(
        [
            Path(__file__).with_name("route_overlap.py"),
            Path(__file__).with_name("draft_routes.py"),
            *(folder / "route.geojson" for folder in folders),
        ]
    )
    ids = [folder.name for folder in folders]
    if cache.is_file():
        previous = read(cache)
        if previous["key"] == key and previous["ids"] == ids:
            return previous["matches"]
    matches = compare(folders)
    save(cache, {"ids": ids, "key": key, "matches": matches})
    return matches


def record_matches(result, matches, count):
    result["uncertainty"]["duplicates"] = (
        f"Compared {count} prepared tracks. Review shared corridors and variants manually. "
        "No match does not exclude duplicates outside the sample."
    )
    result["sources"]["duplicates"] = ["Local route geometries"]
    if matches:
        result["fields"]["duplicates"] = "\n".join(matches)
    else:
        result["fields"].pop("duplicates", None)


def regenerate(slug, field, data=DATA):
    from draft_routes import Index

    previous = load_result(slug, data)
    if previous is None or field not in FIELDS:
        raise ValueError("Unknown field or trail outside prepared set")
    if field == "duplicates":
        if read(folder_for(data, slug) / "metadata.json").get("status") != "needs_review":
            raise ValueError("Only pending drafts can be researched")
        ids = read(STORE / "_comparisons.json")["ids"]
        if slug not in ids or any(not load_result(candidate, data) for candidate in ids):
            raise ValueError("Refresh the prepared set before comparing routes")
        matches = compare_set([folder_for(data, candidate) for candidate in ids])
        record_matches(previous, matches[slug], len(ids))
        save(STORE / (slug + ".json"), previous)
        return previous
    fresh = compute(folder_for(data, slug), Index(Path(data)), previous)
    if field == "elevation_profile":
        previous["elevation_profile"] = fresh["elevation_profile"]
    for key in ("fields", "sources", "uncertainty", "claim_evidence"):
        previous[key].pop(field, None)
        if field in fresh[key]:
            previous[key][field] = fresh[key][field]
    previous["evidence"] = list(
        {item["url"]: item for item in previous["evidence"] + fresh["evidence"]}.values()
    )
    previous.pop("cache_key", None)
    save(STORE / (slug + ".json"), previous)
    return previous


def input_key(folder, version):
    names = ("metadata.json", "generated.json", "original-draft.json", "research-evidence.json")
    return version + digest(folder / name for name in names if (folder / name).is_file())


def pilot_version(data):
    return (
        digest(
            [
                data / "cache/geo-index.json",
                Path(__file__),
                *(
                    Path(__file__).with_name(name)
                    for name in (
                        "draft_routes.py",
                        "import_trails.py",
                        "source_inventory.py",
                        "route_overlap.py",
                    )
                ),
            ]
        )
        if (data / "cache/geo-index.json").exists()
        else None
    )


def run(data, full=False):
    data = data.resolve()
    manifest = STORE / "_pilot.json"
    version = pilot_version(data)
    if full:
        approval = STORE / "_accepted.json"
        if not manifest.is_file() or not approval.is_file():
            raise ValueError("Maintainer acceptance required")
        decision = read(approval)
        pilot = read(manifest)
        if (
            not version
            or pilot.get("version") != version
            or pilot["root"] != str(data)
            or len(pilot["sample"]) != 10
            or decision.get("accepted") is not True
            or decision.get("pilot_sha256") != hashlib.sha256(manifest.read_bytes()).hexdigest()
            or any(
                (load_result(slug, data) or {}).get("cache_key") != input_key(folder_for(data, slug), version)
                or digest([STORE / (slug + ".json")]) != expected
                for slug, expected in pilot["sample"].items()
            )
        ):
            raise ValueError("Missing or stale acceptance")
    folders = [
        folder_for(data, p.parent.name)
        for p in sorted((data / "trails").glob("*/metadata.json"))
        if read(p).get("status") == "needs_review"
    ]
    if not version:
        raise ValueError("Missing geographic index")
    if not folders:
        raise ValueError("No pending drafts")
    if not full:
        folders = choose(data, folders)
    from draft_routes import Index

    comparisons = compare_set(folders)
    index = None
    records = {}
    regions = {}
    missing = {}
    for folder in folders:
        slug = folder.name
        path = STORE / (slug + ".json")
        previous = load_result(slug, data)
        key = input_key(folder, version)
        if not previous or previous.get("cache_key") != key:
            index = index or Index(data)
            result = compute(folder, index, previous)
            result["cache_key"] = key
        else:
            result = previous
        old_digest = json.dumps(previous, sort_keys=True) if previous else None
        record_matches(result, comparisons[slug], len(folders))
        if old_digest != json.dumps(result, sort_keys=True):
            save(path, result)
        records[slug] = digest([path])
        fields = read(path)["fields"]
        region = fields.get("region", "unresolved")
        regions[region] = regions.get(region, 0) + 1
        for field in sorted(FIELDS - fields.keys()):
            missing[field] = missing.get(field, 0) + 1
    if not full:
        save(manifest, {"root": str(data), "sample": records, "version": version})
    save(
        STORE / ("_batch-report.json" if full else "_pilot-report.json"),
        {"regions": regions, "missing": missing, "counts": len(records)},
    )
    print(f"Prepared {len(records)} private suggestions. No approvals or publication.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=DATA)
    parser.add_argument("--full", action="store_true")
    args = parser.parse_args()
    run(args.data, args.full)
