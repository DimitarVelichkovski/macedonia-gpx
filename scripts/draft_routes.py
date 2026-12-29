"""Offline draft generation. Keep source files, human edits and approvals intact."""
import math
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from shapely import force_2d, Point, LineString, STRtree
from shapely.geometry import shape
from shapely.affinity import scale
from import_trails import analyze_tracks, estimate_physical_difficulty

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
MOUNTAINS = """Šar Planina|Шар Планина|Shar Planina|Shar
Baba|Баба|Pelister|Пелистер
Korab|Кораб|Korab massif
Bistra|Бистра
Jakupica|Јакупица
Galičica|Галичица|Galicica|Galichica
Osogovo|Осогово
Skopska Crna Gora|Скопска Црна Гора
Kožuf|Кожуф|Kozuf
Jablanica|Јабланица
Plačkovica|Плачковица|Plachkovica
Vodno|Водно
Stogovo|Стогово
Krčin|Крчин
Belasica|Беласица
Suva Gora|Сува Гора
Golešnica|Голешница
Dobra Voda|Добра Вода
Nidže|Ниџе
Babuna|Бабуна
Višešnica|Вишешница
Žeden|Жеден
Kozjak (Mariovo)|Козјак (Мариово)
Kozjak (Kozjačija)|Козјак (Козјачија)
Karaorman|Караорман
Bilino|Билино
Serta|Серта
Plakenska Planina|Плакенска Планина
Dešat|Дешат
Osoj|Осој
Ilinska Planina|Илинска Планина
Goljak|Голјак
Baba Sač|Баба Сач
Buševa Planina|Бушева Планина
Bigla|Бигла
Klepa|Клепа
Luben|Лубен
Ilin Kamen|Илин Камен
Dautica|Даутица
Oblakovska Planina|Облаковска Планина
Ogražden|Огражден
Straža|Стража
Buković|Буковиќ
Maleševo|Малешевски Планини
Vlaina|Влаина
Dren|Дрен
Selečka Planina|Селечка Планина
Golak|Голак"""
ALIASES = {
    alias.casefold(): line.split("|")[0] for line in MOUNTAINS.splitlines() for alias in line.split("|")
}
SAC = "hiking mountain_hiking demanding_mountain_hiking alpine_hiking demanding_alpine_hiking difficult_alpine_hiking".split()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def project(geom):
    return scale(force_2d(geom), 83000, 111000, origin=(21, 42))


class Index:
    def __init__(self, data=DATA):
        self.rows = defaultdict(list)
        for kind, name, coord, ref in read(data / "cache/geo-index.json"):
            if isinstance(coord, dict):
                point = project(shape(coord))
            elif kind == "terrain":
                point = project(LineString(coord))
            else:
                point = project(Point(coord))
            self.rows[kind].append((point, name, ref))
        expected = ["Vardar", "East", "Southwest", "Southeast", "Pelagonia", "Polog", "Northeast", "Skopje"]
        if sorted((code, name) for _, name, code in self.rows["region"]) != [
            (f"MK00{i}", name) for i, name in enumerate(expected, 1)
        ]:
            raise ValueError("Expected all eight statistical regions")
        self.trees = {k: STRtree([p for p, _, _ in v]) for k, v in self.rows.items()}

    def nearby(self, kind, route, radius):
        if kind not in self.trees:
            return []
        ids = self.trees[kind].query(route, predicate="dwithin", distance=radius)
        return sorted((self.rows[kind][i] for i in ids), key=lambda row: route.distance(row[0]))


def draft(folder, index, original):
    g = read(folder / "generated.json")
    geometry = read(folder / "route.geojson")["geometry"]
    geom = shape(geometry)
    coords = geometry["coordinates"]
    parts = [coords] if geometry["type"] == "LineString" else coords
    segments = [[(p[1], p[0], p[2] if len(p) > 2 else None) for p in part] for part in parts]
    g.update(analyze_tracks([segments]))
    track = project(geom)
    lines = list(track.geoms) if track.geom_type == "MultiLineString" else [track]
    start, finish = Point(lines[0].coords[0]), Point(lines[-1].coords[-1])
    fields, evidence, notes = {}, [], []
    sources = defaultdict(list)

    def remember(row, field):
        _, name, ref = row
        url = "https://www.openstreetmap.org/" + ref
        evidence.append({"label": name, "url": url})
        sources[field].append(url)

    def area(kind, field):
        hits = index.nearby(kind, track, 0)
        if not hits:
            return
        hits.sort(key=lambda row: row[0].intersection(track).length, reverse=True)
        if kind == "region" and hits[0][0].intersection(track).length < track.length * 0.1:
            return
        fields[field] = hits[0][1].removeprefix("Municipality of ")
        if kind == "region":
            sources[field].append("Eurostat GISCO " + hits[0][2])
        else:
            remember(hits[0], field)
        notes.append(f"{field.title()}: " + ", ".join(r[1] for r in hits))

    area("region", "region")
    area("municipality", "municipality")
    area("park", "national_park")
    if "region" not in fields:
        notes.append("Outside or near national boundary. Verify coverage.")
    hint = original.get("review_notes", "").removeprefix("Directory: ").split(" · ")[0]
    mountain = ALIASES.get(original.get("mountain", "").casefold()) or ALIASES.get(hint.casefold())
    if not mountain:
        mountain = {
            "Pelister National Park": "Baba",
            "National Park Galichica": "Galičica",
            "National Park Shar Planina": "Šar Planina",
        }.get(fields.get("national_park"))
    matches = set()
    if not mountain:
        name = original["name"].casefold()
        matches = {v for k, v in ALIASES.items() if re.search(r"(?<!\w)" + re.escape(k) + r"(?!\w)", name)}
        if len(matches) == 1:
            mountain = matches.pop()
        elif matches:
            notes.append("Ambiguous mountain aliases: " + ", ".join(sorted(matches)))
    if mountain:
        fields["mountain"] = mountain

    settlements = index.nearby("settlement", start, 12000)
    if settlements:
        fields["nearest_settlement"] = settlements[0][1]
        remember(settlements[0], "nearest_settlement")
    landmarks = []
    for kind in ("peak", "saddle", "alpine_hut", "wilderness_hut", "monastery", "viewpoint", "settlement"):
        for row in index.nearby(kind, track, 350 if kind == "settlement" else 100):
            if row[1] == kind.replace("_", " "):
                continue
            landmarks.append(row)

    def endpoint(pt):
        candidates = [r for r in landmarks if pt.distance(r[0]) <= 350]
        if not candidates:
            candidates = index.nearby("settlement", pt, 1400)
        if candidates:
            row = min(candidates, key=lambda r: pt.distance(r[0]))
            remember(row, "name")
            return row[1]

    a, b = endpoint(start), endpoint(finish)
    route = {"loop": "possible loop", "out_and_back": "out-and-back route",
             "point_to_point": "point-to-point route"}.get(g["route_type_suggestion"], "route")
    loop = g["route_type_suggestion"] in ("loop", "out_and_back")
    mids = []
    for row in landmarks:
        pos = track.project(row[0], normalized=True)
        if (
            0.08 < pos < 0.92
            and row[1] not in (a, b)
            and all(abs(pos - m[0]) > 0.08 and row[1] != m[1] for m in mids)
        ):
            mids.append((pos, row[1]))
            remember(row, "name")
            if len(mids) == 3:
                break
    via = [n for _, n in sorted(mids)]
    if loop and a and via:
        fields["name"] = " – ".join([a, *via, a])
    elif not loop and a and b and a != b:
        fields["name"] = f"{a} – {b}"
    else:
        notes.append("Confirm endpoints and landmark order before naming.")
    amenities = defaultdict(list)
    for kind, radius in [
        ("parking", 350),
        ("spring", 80),
        ("drinking_water", 80),
        ("alpine_hut", 350),
        ("wilderness_hut", 350),
    ]:
        target = start if kind == "parking" else track
        for row in index.nearby(kind, target, radius)[:2]:
            field = {"spring": "water", "drinking_water": "water", "parking": "parking"}.get(
                kind, "nearby_huts"
            )
            remember(row, field)
            amenities[field].append(
                f"{kind.replace('_',' ')} ({row[1]}), approximately {target.distance(row[0]):.0f} m from {'start' if field == 'parking' else 'track'}"
            )
            notes.append(
                f"Mapped {kind.replace('_',' ')}: {row[1]}, {target.distance(row[0]):.0f} m off {'start' if kind=='parking' else 'track'}. Verify on site."
            )
    for field, items in amenities.items():
        fields[field] = "Mapped " + "; ".join(items) + ". Availability and access unverified."
    grades, surfaces = Counter(), Counter()
    for line, tags, ref in index.nearby("terrain", track, 15):
        overlap = track.intersection(line.buffer(15)).length
        if overlap < 80:
            continue
        if tags.get("sac_scale") in SAC:
            grade = SAC.index(tags["sac_scale"]) + 1
            grades[grade] += round(overlap)
            remember((line, f"Mapped T{grade} segment", ref), "technical_difficulty")
        if tags.get("surface"):
            surfaces[tags["surface"]] += round(overlap)
    if surfaces:
        notes.append(
            "Nearby mapped surfaces: " + ", ".join(k.replace("_", " ") for k, _ in surfaces.most_common(4))
        )
    if grades:
        notes.append(
            "Partial SAC matches: "
            + ", ".join(f"T{k} (~{v} m)" for k, v in grades.items())
            + ". Confirm hardest section."
        )
        fields["technical_difficulty"] = f"T{max(grades)}"
    distance = g["distance_km"]
    ascent = (
        g.get("ascent_m")
        if g.get("elevation_min_m") is not None
        and not any("elevation" in w.lower() for w in g.get("warnings", []))
        else None
    )
    hours = g.get("estimated_duration_hours")
    if hours and hours > 0:
        fields["physical_difficulty"] = estimate_physical_difficulty(distance, ascent, hours)
    if not fields.get("name") and a:
        if loop:
            fields["name"] = f"{a} {route}"
    if mountain:
        sources["mountain"] = ["Private draft alias or park association", *sources.get("national_park", [])]
    if hours:
        sources["physical_difficulty"] = ["GPX walking time including ascent, descent and gradient"]
    place = " in the " + fields["region"] + " region" if fields.get("region") else ""
    text = f"This {distance:g} km {route}{place}"
    if a:
        text += f" starts near {a}"
        if not loop and b:
            text += f" and ends near {b}"
    else:
        text += " follows the recorded GPS track"
    sentences = [text + "."]
    if mids:
        sentences.append(
            "The track passes close to "
            + " and then ".join(
                f"{name} (about {pos*distance:.1f} km from the start)" for pos, name in sorted(mids)
            )
            + "."
        )
    if ascent is not None:
        sentences.append(
            f"Elevations range from {g['elevation_min_m']:,} to {g['elevation_max_m']:,} m, with {ascent:,} m of total ascent and {g['descent_m']:,} m of descent."
        )
        if hours:
            sentences.append(
                f"Allow roughly {hours:g} hours of walking time, excluding breaks and delays from trail conditions."
            )
    if not loop:
        sentences.append("Plan onward transport from the finish or allow extra time for the return.")
    if len(lines) > 1:
        sentences.append(
            f"The recording contains {len(lines)} separate segments. Distances exclude gaps between them."
        )
    if ascent is None:
        sentences.append(
            "The elevation record is incomplete or unreliable. Ascent, descent and walking time need an independent check."
        )
    if "nearest_settlement" in fields:
        sentences.append(f"The nearest mapped settlement to the start is {fields['nearest_settlement']}.")
    if g["route_type_suggestion"] == "out_and_back":
        sentences.append("Much of the return follows the outward track. Check the turnaround on the map.")
    elif loop:
        sentences.append(
            f"The recorded endpoints are about {g['finish_gap_m']:.0f} metres apart. Check the connection before treating this as a continuous circuit."
        )
    gap = g.get("finish_gap_m")
    if not loop and gap is not None:
        sentences.append(
            f"The finish is approximately {gap/1000:.1f} km from the start in a straight line."
        )
    for sentence in (
        "The route type is estimated from the endpoints and retracing, so the line may include detours or retraced sections.",
        "Mapped features near a GPS track may lie on a separate path or across a barrier.",
        "The recording does not establish whether the path is marked, open to walkers or passable in current conditions.",
        "Check the proposed start, finish and any connecting paths against a current local map before departure.",
        "Snow and ice require a separate assessment from the normal snow-free terrain grade.",
    ):
        if len(" ".join(sentences).split()) >= 100:
            break
        sentences.append(sentence)
    while len(" ".join(sentences).split()) > 150 and len(sentences) > 1:
        sentences.pop()
    fields["description"] = " ".join(sentences)
    sources["description"] = [
        "GPX track and summary",
        *sources.get("name", []),
        *sources.get("region", []),
        *sources.get("nearest_settlement", []),
    ]
    uncertainty = {
        key: "Mapped or inferred candidate. Verify against current local evidence." for key in fields
    }
    uncertainty.update(
        {
            "physical_difficulty": "Estimated walking duration. Incomplete elevation can underestimate effort.",
            "technical_difficulty": "Snow-free only. Nearby mapped segments may be parallel paths. Verify the hardest section before use.",
            "winter_conditions": "No assessment of snow, ice or winter hazards from geometry.",
            "water": "Map proximity cannot confirm access, flow or potability.",
            "mountain": "Name alias or park association, not a surveyed mountain boundary.",
            "region": "Longest mapped intersection. Check boundary crossings.",
        }
    )
    return {
        "fields": fields,
        "notes": notes,
        "sources": dict(sources),
        "uncertainty": uncertainty,
        "evidence": list({r["url"]: r for r in evidence}.values()),
        "elevation_profile": profile(geom) if ascent is not None else [],
    }


def profile(geom):
    """Sample the recorded elevations at cumulative distances without bridging gaps."""
    lines = list(geom.geoms) if geom.geom_type == "MultiLineString" else [geom]
    distance = 0
    points = []
    for line in lines:
        previous = None
        for x, y, *z in line.coords:
            if not z or not math.isfinite(z[0]):
                return []
            if previous:
                distance += math.hypot((x - previous[0]) * 83, (y - previous[1]) * 111)
            points.append([round(distance, 3), round(z[0])])
            previous = x, y
    return points[: -1 : max(1, len(points) // 250)] + points[-1:]
