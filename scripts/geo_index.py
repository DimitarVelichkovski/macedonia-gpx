"""Create a private regional index from Eurostat GISCO and OpenStreetMap."""
import json
from pathlib import Path

import osmium
from shapely import from_wkb, to_geojson

CACHE = Path("data/cache")
REGIONS = ["Vardar", "East", "Southwest", "Southeast", "Pelagonia", "Polog", "Northeast", "Skopje"]


def build():
    records = []
    for f in json.loads((CACHE / "nuts.json").read_text())["features"]:
        code = f["properties"]["NUTS_ID"]
        if code in {f"MK00{i}" for i in range(1, 9)}:
            records.append(("region", REGIONS[int(code[2:]) - 1], f["geometry"], code))
    factory = osmium.geom.WKBFactory()
    for obj in osmium.FileProcessor(CACHE / "mk.osm.pbf").with_locations().with_areas():
        t = obj.tags
        name = t.get("name:en") or t.get("name:mk") or t.get("name")
        kind = None
        if obj.is_node():
            if t.get("place") in {"city", "town", "village", "hamlet"}:
                kind = "settlement"
            elif t.get("natural") in {"peak", "saddle", "waterfall", "spring"}:
                kind = t["natural"]
            elif t.get("tourism") in {"alpine_hut", "wilderness_hut", "viewpoint"}:
                kind = t["tourism"]
            elif t.get("amenity") in {"drinking_water", "parking", "monastery"}:
                kind = t["amenity"]
            if kind and (
                name or kind in {"parking", "drinking_water", "spring", "alpine_hut", "wilderness_hut"}
            ):
                records.append(
                    (
                        kind,
                        name or kind.replace("_", " "),
                        [obj.location.lon, obj.location.lat],
                        f"node/{obj.id}",
                    )
                )
        elif obj.is_way() and len(obj.nodes) >= 2:
            if t.get("highway") and (t.get("sac_scale") or t.get("surface") or t.get("trail_visibility")):
                tags = {k: t[k] for k in ("sac_scale", "surface", "trail_visibility") if k in t}
                records.append(("terrain", tags, [[n.lon, n.lat] for n in obj.nodes], f"way/{obj.id}"))
            elif t.get("amenity") == "parking":
                records.append(
                    ("parking", name or "parking", [obj.nodes[0].lon, obj.nodes[0].lat], f"way/{obj.id}")
                )
        elif obj.is_area() and name:
            if t.get("admin_level") == "7":
                kind = "municipality"
            elif t.get("boundary") == "national_park":
                kind = "park"
            if kind:
                area = from_wkb(factory.create_multipolygon(obj))
                records.append(
                    (
                        kind,
                        name,
                        json.loads(to_geojson(area)),
                        f"{'way' if obj.from_way() else 'relation'}/{obj.orig_id()}",
                    )
                )
    (CACHE / "geo-index.json").write_text(json.dumps(records, ensure_ascii=False))


if __name__ == "__main__":
    build()
