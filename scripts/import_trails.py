#!/usr/bin/env python3
"""
Bulk-import GPX files into reviewable trail packages.

Standard-library only.

Default workflow:
    python3 import_trails.py

This recursively scans:
    data/incoming

and writes:
    data/trails/<trail-slug>/
        route.gpx
        route.geojson
        metadata.json
        generated.json
        REVIEW.md

It also writes:
    data/trails/REVIEW_INDEX.md
    data/trails/review-index.csv
    data/trails/import-report.json
    data/cache/http/

Online enrichment is conservative:
- Nominatim reverse geocoding for administrative location
- Overpass API for nearby peaks, settlements, parking, springs and drinking water
- Wikipedia geosearch for nearby reference articles
- Direct OpenStreetMap, OpenTopoMap and Wikipedia source links

The script does not mark routes as published and does not claim field verification.
Original GPX files are left untouched unless --move-processed is supplied.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import math
import re
import shutil
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET


EARTH_RADIUS_M = 6_371_008.8
DEFAULT_INPUT = Path("data/incoming")
DEFAULT_OUTPUT = Path("data/trails")
DEFAULT_PROCESSED = Path("data/processed")
DEFAULT_CACHE = Path("data/cache/http")

NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php"

SEASONS = ("winter", "spring", "summer", "autumn")


TrackPoint = tuple[float, float, float | None]
TrackSegment = list[TrackPoint]
Track = list[TrackSegment]


@dataclass
class ParsedGpx:
    tracks: list[Track]
    track_names: list[str]
    waypoints: list[dict[str, Any]]


class HttpClient:
    """Small cached HTTP JSON client with polite request spacing."""

    def __init__(
        self,
        cache_dir: Path,
        user_agent: str,
        min_interval_seconds: float = 1.1,
        timeout_seconds: float = 30.0,
    ) -> None:
        self.cache_dir = cache_dir
        self.user_agent = user_agent
        self.min_interval_seconds = min_interval_seconds
        self.timeout_seconds = timeout_seconds
        self.last_request_monotonic = 0.0
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    def get_json(
        self,
        url: str,
        *,
        method: str = "GET",
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
        cache_key: str | None = None,
    ) -> Any:
        key_material = cache_key or f"{method}\n{url}\n{body!r}"
        cache_name = hashlib.sha256(key_material.encode("utf-8")).hexdigest() + ".json"
        cache_path = self.cache_dir / cache_name

        if cache_path.exists():
            return json.loads(cache_path.read_text(encoding="utf-8"))

        elapsed = time.monotonic() - self.last_request_monotonic
        if elapsed < self.min_interval_seconds:
            time.sleep(self.min_interval_seconds - elapsed)

        request_headers = {
            "User-Agent": self.user_agent,
            "Accept": "application/json",
        }
        if headers:
            request_headers.update(headers)

        request = urllib.request.Request(
            url,
            data=body,
            headers=request_headers,
            method=method,
        )

        try:
            with urllib.request.urlopen(
                request,
                timeout=self.timeout_seconds,
            ) as response:
                raw = response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(
                f"HTTP {exc.code} for {url}: {detail[:300]}"
            ) from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(f"Request failed for {url}: {exc.reason}") from exc

        self.last_request_monotonic = time.monotonic()
        parsed = json.loads(raw)
        cache_path.write_text(
            json.dumps(parsed, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        return parsed


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def clean_text(value: str | None, fallback: str) -> str:
    if value is None:
        return fallback
    cleaned = " ".join(value.split())
    return cleaned or fallback


def transliterate_ascii(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value)
    return normalized.encode("ascii", "ignore").decode("ascii")


def slugify(value: str) -> str:
    ascii_value = transliterate_ascii(value).lower()
    return re.sub(r"[^a-z0-9]+", "-", ascii_value).strip("-")


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def existing_destination(output: Path, source: Path) -> Path | None:
    source_name = source.name.casefold()
    source_hash = file_sha256(source)
    for generated_path in output.glob("*/generated.json"):
        try:
            generated = json.loads(generated_path.read_text(encoding="utf-8-sig"))
        except (OSError, json.JSONDecodeError):
            continue
        recorded_name = Path(str(generated.get("source_file", ""))).name.casefold()
        if generated.get("source_sha256") == source_hash or recorded_name == source_name:
            return generated_path.parent
    return None


def unique_destination(output: Path, desired_slug: str, source: Path) -> tuple[str, Path]:
    slug = desired_slug or f"trail-{hashlib.sha1(str(source).encode()).hexdigest()[:8]}"
    candidate = output / slug
    if not candidate.exists():
        return slug, candidate

    suffix = hashlib.sha1(str(source.resolve()).encode("utf-8")).hexdigest()[:8]
    unique_slug = f"{slug}-{suffix}"
    return unique_slug, output / unique_slug


def distance(a: TrackPoint, b: TrackPoint) -> float:
    lat1, lon1, _ = a
    lat2, lon2, _ = b
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = phi2 - phi1
    delta_lambda = math.radians(lon2 - lon1)

    haversine = (
        math.sin(delta_phi / 2) ** 2
        + math.cos(phi1)
        * math.cos(phi2)
        * math.sin(delta_lambda / 2) ** 2
    )
    haversine = min(1.0, max(0.0, haversine))
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(haversine))


def parse_gpx(path: Path) -> ParsedGpx:
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as exc:
        raise ValueError(f"Invalid GPX XML: {exc}") from exc

    namespace = root.tag.split("}")[0].strip("{") if "}" in root.tag else ""

    def q(name: str) -> str:
        return f"{{{namespace}}}{name}" if namespace else name

    tracks: list[Track] = []
    track_names: list[str] = []
    waypoints: list[dict[str, Any]] = []

    for track_index, track_node in enumerate(root.findall(q("trk")), start=1):
        name_node = track_node.find(q("name"))
        track_name = clean_text(
            name_node.text if name_node is not None else None,
            f"Unnamed track {track_index}",
        )

        track: Track = []
        for segment_node in track_node.findall(q("trkseg")):
            segment: TrackSegment = []
            for point_node in segment_node.findall(q("trkpt")):
                try:
                    latitude = float(point_node.attrib["lat"])
                    longitude = float(point_node.attrib["lon"])
                except (KeyError, ValueError) as exc:
                    raise ValueError(
                        f"Invalid track point coordinates in {path}"
                    ) from exc

                elevation_node = point_node.find(q("ele"))
                elevation: float | None = None
                if elevation_node is not None and elevation_node.text:
                    try:
                        elevation = float(elevation_node.text)
                    except ValueError:
                        elevation = None

                segment.append((latitude, longitude, elevation))

            if segment:
                track.append(segment)

        if track:
            tracks.append(track)
            track_names.append(track_name)

    # Some planners export GPX routes (<rte>) instead of recorded tracks (<trk>).
    for route_index, route_node in enumerate(root.findall(q("rte")), start=1):
        name_node = route_node.find(q("name"))
        route_name = clean_text(name_node.text if name_node is not None else None, f"Route {route_index}")
        segment: TrackSegment = []
        for point_node in route_node.findall(q("rtept")):
            try:
                latitude=float(point_node.attrib["lat"]); longitude=float(point_node.attrib["lon"])
            except (KeyError, ValueError):
                continue
            elevation_node=point_node.find(q("ele")); elevation=None
            if elevation_node is not None and elevation_node.text:
                try: elevation=float(elevation_node.text)
                except ValueError: elevation=None
            segment.append((latitude,longitude,elevation))
        if segment:
            tracks.append([segment]); track_names.append(route_name)

    for waypoint_node in root.findall(q("wpt")):
        try:
            latitude = float(waypoint_node.attrib["lat"])
            longitude = float(waypoint_node.attrib["lon"])
        except (KeyError, ValueError):
            continue

        name_node = waypoint_node.find(q("name"))
        waypoints.append(
            {
                "lat": latitude,
                "lon": longitude,
                "name": clean_text(
                    name_node.text if name_node is not None else None,
                    "Waypoint",
                ),
            }
        )

    if not tracks:
        raise ValueError("GPX contains no usable tracks")

    return ParsedGpx(
        tracks=tracks,
        track_names=track_names,
        waypoints=waypoints,
    )


def flatten_segments(tracks: list[Track]) -> list[TrackSegment]:
    return [
        segment
        for track in tracks
        for segment in track
        if segment
    ]


def representative_point(points: list[TrackPoint]) -> TrackPoint:
    """Return the point nearest half the cumulative route distance."""
    if len(points) == 1:
        return points[0]

    distances = [distance(a, b) for a, b in zip(points, points[1:])]
    target = sum(distances) / 2
    walked = 0.0

    for index, leg in enumerate(distances):
        walked += leg
        if walked >= target:
            return points[index + 1]

    return points[-1]


def estimate_ascent_descent(
    segments: list[TrackSegment],
    elevation_noise_threshold_m: float = 2.0,
) -> tuple[float, float]:
    gain = 0.0
    loss = 0.0

    for segment in segments:
        baseline = None
        for _, _, elevation in segment:
            if elevation is None or baseline is None:
                baseline = elevation
                continue
            delta = elevation - baseline
            if abs(delta) >= elevation_noise_threshold_m:
                gain += max(0, delta)
                loss += max(0, -delta)
                baseline = elevation

    return gain, loss


def estimate_duration_hours(distance_km: float, ascent_m: float, descent_m: float = 0) -> float:
    """Planning heuristic. Add descent time and a penalty above 15% mean absolute grade."""
    vertical = ascent_m + descent_m
    steep = max(0, vertical - 150 * distance_km)
    return distance_km / 5 + ascent_m / 600 + descent_m / 1200 + steep / 1200


def route_shape(segments, length, gap):
    """Compare opposing positions at equal travel distances, independent of sampling rate."""
    if gap >= 200 or gap > length * 0.25:
        return "point_to_point"
    if len(segments) != 1 or not length:
        return "unknown"
    samples = []
    travelled = 0
    for a, b in zip(segments[0], segments[0][1:]):
        step = distance(a, b)
        while step and len(samples) < 41 and length * len(samples) / 40 <= travelled + step:
            ratio = (length * len(samples) / 40 - travelled) / step
            samples.append(tuple(a[i] + ratio * (b[i] - a[i]) for i in (0, 1)) + (None,))
        travelled += step
    if len(samples) == 40:
        samples.append(segments[0][-1])
    tolerance = min(50, length * 0.05)
    matches = sum(distance(samples[i], samples[-1-i]) <= tolerance for i in range(1, 20))
    return "out_and_back" if matches >= 15 else "loop"


def estimate_physical_difficulty(
    distance_km: float,
    ascent_m: float,
    duration_hours: float,
) -> str:
    if duration_hours < 2:
        return "easy"
    if duration_hours < 4:
        return "moderate"
    if duration_hours <= 6:
        return "hard"
    return "very_hard"


def analyze_tracks(tracks: list[Track]) -> dict[str, Any]:
    segments = flatten_segments(tracks)
    points = [point for segment in segments for point in segment]

    if len(points) < 2:
        raise ValueError("GPX needs at least two track points")

    if any(not (-90 <= lat <= 90 and -180 <= lon <= 180)
           or (elevation is not None and not math.isfinite(elevation))
           for lat, lon, elevation in points):
        raise ValueError("Invalid track coordinates or elevation")

    total_distance_m = sum(
        distance(a, b)
        for segment in segments
        for a, b in zip(segment, segment[1:])
    )

    elevations = [point[2] for point in points if point[2] is not None]
    ascent_m, descent_m = estimate_ascent_descent(segments)
    finish_gap_m = distance(points[0], points[-1])
    distance_km = total_distance_m / 1000.0
    duration_hours = estimate_duration_hours(distance_km, ascent_m, descent_m)
    midpoint = representative_point(points)

    warnings: list[str] = []
    if len(tracks) != 1:
        warnings.append(f"Expected one track; found {len(tracks)}")
    if len(segments) != 1:
        warnings.append(
            f"Found {len(segments)} segments; GeoJSON preserves them separately"
        )
    if len(elevations) != len(points):
        warnings.append("Some track points have no elevation")
    if elevations and math.isclose(max(elevations), min(elevations)):
        warnings.append(
            "Elevation values are constant; elevation statistics are unusable"
        )

    average_grade_percent = (
        ascent_m / total_distance_m * 100.0
        if total_distance_m > 0
        else 0.0
    )

    return {
        "point_count": len(points),
        "track_count": len(tracks),
        "segment_count": len(segments),
        "distance_km": round(distance_km, 2),
        "ascent_m": round(ascent_m),
        "descent_m": round(descent_m),
        "elevation_min_m": round(min(elevations)) if elevations else None,
        "elevation_max_m": round(max(elevations)) if elevations else None,
        "average_ascent_grade_percent": round(average_grade_percent, 1),
        "mean_absolute_grade_percent": round(100 * (ascent_m + descent_m) / total_distance_m, 1)
        if total_distance_m and len(elevations) == len(points) else None,
        "estimated_duration_hours": round(duration_hours, 1),
        "estimated_duration_range_hours": {
            "min": round(max(0.5, duration_hours * 0.9), 1),
            "max": round(max(1.0, duration_hours * 1.3), 1),
        },
        "physical_difficulty_suggestion": estimate_physical_difficulty(
            distance_km,
            ascent_m,
            round(duration_hours, 1),
        ),
        "start": {"lat": points[0][0], "lon": points[0][1]},
        "midpoint": {"lat": midpoint[0], "lon": midpoint[1]},
        "finish": {"lat": points[-1][0], "lon": points[-1][1]},
        "finish_gap_m": round(finish_gap_m),
        "route_type_suggestion": route_shape(segments, total_distance_m, finish_gap_m),
        "warnings": warnings,
    }


def nominatim_reverse(
    client: HttpClient,
    latitude: float,
    longitude: float,
) -> dict[str, Any]:
    params = urllib.parse.urlencode(
        {
            "lat": f"{latitude:.7f}",
            "lon": f"{longitude:.7f}",
            "format": "jsonv2",
            "addressdetails": 1,
            "zoom": 10,
        }
    )
    return client.get_json(
        f"{NOMINATIM_REVERSE_URL}?{params}",
        cache_key=f"nominatim:{latitude:.5f},{longitude:.5f}",
    )


def osm_object_url(result: dict[str, Any]) -> str | None:
    osm_type = result.get("osm_type")
    osm_id = result.get("osm_id")
    type_map = {
        "node": "node",
        "way": "way",
        "relation": "relation",
    }
    if osm_type not in type_map or osm_id is None:
        return None
    return f"https://www.openstreetmap.org/{type_map[osm_type]}/{osm_id}"


def overpass_nearby(
    client: HttpClient,
    latitude: float,
    longitude: float,
    radius_m: int = 15_000,
) -> dict[str, Any]:
    query = f"""
[out:json][timeout:30];
(
  nwr(around:{radius_m},{latitude:.7f},{longitude:.7f})["natural"="peak"]["name"];
  nwr(around:{radius_m},{latitude:.7f},{longitude:.7f})["place"~"city|town|village|hamlet"]["name"];
  nwr(around:5000,{latitude:.7f},{longitude:.7f})["amenity"="parking"];
  nwr(around:5000,{latitude:.7f},{longitude:.7f})["natural"="spring"];
  nwr(around:5000,{latitude:.7f},{longitude:.7f})["amenity"="drinking_water"];
);
out center tags;
""".strip()

    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    return client.get_json(
        OVERPASS_URL,
        method="POST",
        body=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        cache_key=f"overpass:{latitude:.4f},{longitude:.4f}:{radius_m}",
    )


def element_coordinates(element: dict[str, Any]) -> tuple[float, float] | None:
    if "lat" in element and "lon" in element:
        return float(element["lat"]), float(element["lon"])

    center = element.get("center")
    if isinstance(center, dict) and "lat" in center and "lon" in center:
        return float(center["lat"]), float(center["lon"])

    return None


def overpass_element_url(element: dict[str, Any]) -> str | None:
    element_type = element.get("type")
    element_id = element.get("id")
    if element_type not in {"node", "way", "relation"} or element_id is None:
        return None
    return f"https://www.openstreetmap.org/{element_type}/{element_id}"


def summarize_overpass(
    response: dict[str, Any],
    latitude: float,
    longitude: float,
) -> dict[str, list[dict[str, Any]]]:
    categories: dict[str, list[dict[str, Any]]] = {
        "peaks": [],
        "settlements": [],
        "parking_candidates": [],
        "water_candidates": [],
    }

    origin: TrackPoint = (latitude, longitude, None)

    for element in response.get("elements", []):
        tags = element.get("tags", {})
        coordinates = element_coordinates(element)
        if coordinates is None:
            continue

        lat, lon = coordinates
        distance_m = round(distance(origin, (lat, lon, None)))
        item = {
            "name": tags.get("name") or tags.get("name:en") or "Unnamed",
            "distance_m": distance_m,
            "lat": lat,
            "lon": lon,
            "osm_url": overpass_element_url(element),
            "tags": {
                key: value
                for key, value in tags.items()
                if key in {
                    "natural",
                    "place",
                    "amenity",
                    "drinking_water",
                    "access",
                    "fee",
                    "surface",
                }
            },
        }

        if tags.get("natural") == "peak":
            categories["peaks"].append(item)
        elif tags.get("place") in {"city", "town", "village", "hamlet"}:
            categories["settlements"].append(item)
        elif tags.get("amenity") == "parking":
            categories["parking_candidates"].append(item)
        elif (
            tags.get("natural") == "spring"
            or tags.get("amenity") == "drinking_water"
        ):
            categories["water_candidates"].append(item)

    for values in categories.values():
        values.sort(key=lambda item: item["distance_m"])
        del values[8:]

    return categories


def wikipedia_geosearch(
    client: HttpClient,
    latitude: float,
    longitude: float,
    radius_m: int = 10_000,
) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "list": "geosearch",
            "gscoord": f"{latitude:.7f}|{longitude:.7f}",
            "gsradius": min(radius_m, 10_000),
            "gslimit": 8,
            "format": "json",
            "origin": "*",
        }
    )
    response = client.get_json(
        f"{WIKIPEDIA_API_URL}?{params}",
        cache_key=f"wikipedia:{latitude:.4f},{longitude:.4f}:{radius_m}",
    )

    articles = []
    for item in response.get("query", {}).get("geosearch", []):
        title = str(item.get("title", "")).strip()
        if not title:
            continue
        articles.append(
            {
                "title": title,
                "distance_m": round(float(item.get("dist", 0))),
                "url": (
                    "https://en.wikipedia.org/wiki/"
                    + urllib.parse.quote(title.replace(" ", "_"))
                ),
            }
        )
    return articles


def location_from_nominatim(result: dict[str, Any]) -> dict[str, str]:
    address = result.get("address", {})

    country = clean_text(address.get("country"), "")
    region = clean_text(
        address.get("state")
        or address.get("region")
        or address.get("county")
        or address.get("state_district"),
        "",
    )
    municipality = clean_text(
        address.get("municipality")
        or address.get("county")
        or address.get("city_district"),
        "",
    )
    nearest_place = clean_text(
        address.get("village")
        or address.get("town")
        or address.get("city")
        or address.get("hamlet")
        or address.get("locality"),
        "",
    )

    return {
        "country": country,
        "region": region,
        "municipality": municipality,
        "nearest_place": nearest_place,
        "display_name": clean_text(result.get("display_name"), ""),
    }


def build_source_links(
    analysis: dict[str, Any],
    reverse_result: dict[str, Any] | None,
    wikipedia_articles: list[dict[str, Any]],
) -> list[dict[str, str]]:
    # Nearby map objects and articles remain useful private research candidates in
    # generated.json, but they are not trail-specific evidence. Curators add only
    # a page that actually describes the route to metadata.json.
    return []


def infer_hazards(analysis: dict[str, Any]) -> list[str]:
    hazards: list[str] = []

    ascent = analysis["ascent_m"]
    distance_km = analysis["distance_km"]
    max_elevation = analysis["elevation_max_m"]
    finish_gap = analysis["finish_gap_m"]
    average_grade = analysis["average_ascent_grade_percent"]

    if ascent >= 1_000:
        hazards.append("Very sustained ascent")
    elif ascent >= 600:
        hazards.append("Sustained ascent")

    if average_grade >= 12:
        hazards.append("Steep route profile")

    if max_elevation is not None and max_elevation >= 1_800:
        hazards.append(
            "High-mountain weather exposure; exact terrain exposure not verified"
        )

    if finish_gap >= 500:
        hazards.append("Route endpoint differs from start")

    if distance_km >= 20:
        hazards.append("Long route with significant time commitment")

    return hazards


def duration_text(analysis: dict[str, Any]) -> str:
    minimum = analysis["estimated_duration_range_hours"]["min"]
    maximum = analysis["estimated_duration_range_hours"]["max"]
    return f"{minimum:g}–{maximum:g} hours"


def create_description(
    name: str,
    analysis: dict[str, Any],
    location: dict[str, str],
    nearby: dict[str, list[dict[str, Any]]],
) -> str:
    distance_km = analysis["distance_km"]
    ascent_m = analysis["ascent_m"]
    route_type = analysis["route_type_suggestion"].replace("_", "-")

    start_place = location.get("nearest_place", "")
    if not start_place and nearby["settlements"]:
        start_place = nearby["settlements"][0]["name"]

    peak_name = nearby["peaks"][0]["name"] if nearby["peaks"] else ""

    if start_place and peak_name:
        opening = (
            f"A {route_type} hiking route beginning near {start_place} "
            f"in the direction of {peak_name}."
        )
    elif start_place:
        opening = f"A {route_type} hiking route beginning near {start_place}."
    else:
        opening = f"A {route_type} hiking route generated from the supplied GPX."

    effort = (
        f"The recorded track covers approximately {distance_km:g} km "
        f"with about {ascent_m:,} m of calculated ascent."
    )

    caution = (
        "Location, access, terrain and trail-condition details require human review."
    )

    return f"{opening} {effort} {caution}"


def create_metadata(
    *,
    slug: str,
    name: str,
    analysis: dict[str, Any],
    location: dict[str, str],
    nearby: dict[str, list[dict[str, Any]]],
    sources: list[dict[str, str]],
    source_label: str,
    rights_confirmed: bool,
) -> dict[str, Any]:
    nearest_peak = nearby["peaks"][0]["name"] if nearby["peaks"] else ""
    nearest_place = (
        location.get("nearest_place", "")
        or (
            nearby["settlements"][0]["name"]
            if nearby["settlements"]
            else ""
        )
    )

    if nearby["water_candidates"]:
        water = (
            "Mapped spring or drinking-water candidates exist near the route, "
            "but availability and potability are not verified. Carry the full "
            "amount needed until locally confirmed."
        )
    else:
        water = (
            "No reliable route-specific drinking-water information was found. "
            "Carry the full amount needed."
        )

    if nearest_place:
        access = (
            f"The GPX begins near {nearest_place}. Check road conditions, "
            "seasonal access and return transport before setting out."
        )
    else:
        access = (
            "Road access and return transport were not verified. "
            "Review the start coordinate before setting out."
        )

    if nearby["parking_candidates"]:
        parking = (
            "OpenStreetMap contains nearby parking candidates, but suitability, "
            "access and capacity are not verified."
        )
    else:
        parking = "No route-specific parking information was verified."

    review_items = [
        "Automatically generated draft",
        "Confirm trail name and mountain/region",
        "Verify access, parking, water and markings locally",
        "Review technical difficulty and hazards",
    ]
    if not rights_confirmed:
        review_items.append("Confirm publication rights")

    return {
        "slug": slug,
        "name": name,
        "status": "needs_review",
        "region": location.get("region", ""),
        "mountain": nearest_peak,
        "description": create_description(
            name,
            analysis,
            location,
            nearby,
        ),
        "physical_difficulty": analysis["physical_difficulty_suggestion"],
        "technical_difficulty": "unknown",
        "water": water,
        "access": access,
        "parking": parking,
        "markings": "Current marking condition not verified.",
        "hazards": infer_hazards(analysis),
        "recommended_seasons": [],  # Requires trail-specific evidence.
        "source": source_label,
        "rights_confirmed": rights_confirmed,
        "verified_on": None,
        "review_notes": "; ".join(review_items) + ".",
        "sources": sources,
        "_suggested_location": {
            "country": location.get("country", ""),
            "region": location.get("region", ""),
            "municipality": location.get("municipality", ""),
            "nearest_place": nearest_place,
            "nearest_peak": nearest_peak,
            "reverse_geocoded_display_name": location.get("display_name", ""),
        },
        "_automatic_estimates": {
            "distance_km": analysis["distance_km"],
            "ascent_m": analysis["ascent_m"],
            "descent_m": analysis["descent_m"],
            "elevation_min_m": analysis["elevation_min_m"],
            "elevation_max_m": analysis["elevation_max_m"],
            "estimated_duration": duration_text(analysis),
            "route_type": analysis["route_type_suggestion"],
        },
    }


def geojson_position(point: TrackPoint) -> list[float]:
    latitude, longitude, elevation = point
    if elevation is None:
        return [longitude, latitude]
    return [longitude, latitude, elevation]


def create_geojson(
    tracks: list[Track],
    slug: str,
    name: str,
) -> dict[str, Any]:
    lines = [
        [geojson_position(point) for point in segment]
        for segment in flatten_segments(tracks)
    ]

    if len(lines) == 1:
        geometry: dict[str, Any] = {
            "type": "LineString",
            "coordinates": lines[0],
        }
    else:
        geometry = {
            "type": "MultiLineString",
            "coordinates": lines,
        }

    return {
        "type": "Feature",
        "properties": {"slug": slug, "name": name},
        "geometry": geometry,
    }


def markdown_link(label: str, url: str) -> str:
    escaped_label = label.replace("[", r"\[").replace("]", r"\]")
    escaped_url = url.replace(")", "%29")
    return f"[{escaped_label}]({escaped_url})"


def create_review_markdown(
    *,
    source_path: Path,
    metadata: dict[str, Any],
    generated: dict[str, Any],
) -> str:
    sources = metadata.get("sources", [])
    location = metadata.get("_suggested_location", {})
    warnings = generated.get("warnings", [])
    nearby = generated.get("nearby_osm", {})

    lines = [
        f"# Trail review: {metadata['name']}",
        "",
        f"**Status:** `{metadata['status']}`  ",
        f"**Source file:** `{source_path}`  ",
        f"**Slug:** `{metadata['slug']}`",
        "",
        "## Route summary",
        "",
        f"- Distance: **{generated['distance_km']} km**",
        f"- Calculated ascent/descent: **+{generated['ascent_m']} m / -{generated['descent_m']} m**",
        f"- Elevation: **{generated['elevation_min_m']}–{generated['elevation_max_m']} m**",
        f"- Estimated duration: **{duration_text(generated)}**",
        f"- Route type suggestion: **{generated['route_type_suggestion']}**",
        f"- Physical difficulty suggestion: **{generated['physical_difficulty_suggestion']}**",
        f"- Technical difficulty: **manual review required**",
        f"- Track points/segments: **{generated['point_count']} / {generated['segment_count']}**",
        "",
        "## Generated description",
        "",
        metadata["description"],
        "",
        "## Suggested location",
        "",
        f"- Country: {location.get('country') or 'Not found'}",
        f"- Region: {location.get('region') or 'Not found'}",
        f"- Municipality: {location.get('municipality') or 'Not found'}",
        f"- Nearest place: {location.get('nearest_place') or 'Not found'}",
        f"- Nearest mapped peak: {location.get('nearest_peak') or 'Not found'}",
        "",
        "## Draft operational information",
        "",
        f"**Access:** {metadata['access']}",
        "",
        f"**Parking:** {metadata['parking']}",
        "",
        f"**Water:** {metadata['water']}",
        "",
        f"**Markings:** {metadata['markings']}",
        "",
        "## Suggested hazards",
        "",
    ]

    hazards = metadata.get("hazards", [])
    lines.extend(
        [f"- {hazard}" for hazard in hazards]
        if hazards
        else ["- No automatic hazard suggestions; this does not mean the route is hazard-free."]
    )

    lines.extend(["", "## Nearby mapped candidates", ""])

    for category, title in (
        ("settlements", "Settlements"),
        ("peaks", "Peaks"),
        ("parking_candidates", "Parking"),
        ("water_candidates", "Water"),
    ):
        lines.append(f"### {title}")
        items = nearby.get(category, [])
        if not items:
            lines.append("")
            lines.append("No candidates found.")
        else:
            lines.append("")
            for item in items:
                label = (
                    f"{item['name']} "
                    f"({item['distance_m'] / 1000:.1f} km from route midpoint)"
                )
                if item.get("osm_url"):
                    lines.append(f"- {markdown_link(label, item['osm_url'])}")
                else:
                    lines.append(f"- {label}")
        lines.append("")

    lines.extend(["## Sources and research links", ""])
    if sources:
        lines.extend(
            f"- {markdown_link(source['label'], source['url'])}"
            for source in sources
        )
    else:
        lines.append("- No online sources generated.")

    lines.extend(["", "## Import warnings", ""])
    lines.extend(
        [f"- {warning}" for warning in warnings]
        if warnings
        else ["- No structural GPX warnings."]
    )

    lines.extend(
        [
            "",
            "## Human review checklist",
            "",
            "- [ ] Trail name is correct",
            "- [ ] Region and mountain are correct",
            "- [ ] Description contains no unsupported claims",
            "- [ ] Physical difficulty is reasonable",
            "- [ ] Technical difficulty is assigned from actual terrain knowledge",
            "- [ ] Water information is locally verified",
            "- [ ] Access and parking are locally verified",
            "- [ ] Marking condition is checked",
            "- [ ] Hazards are complete",
            "- [ ] Recommended seasons are appropriate",
            "- [ ] Publication rights are confirmed",
            "- [ ] `status` can be changed from `needs_review` to `published`",
            "",
            "## Decision",
            "",
            "- [ ] Keep and edit",
            "- [ ] Duplicate",
            "- [ ] Remove",
            "- [ ] Needs local verification",
            "",
        ]
    )

    return "\n".join(lines)


def write_json(path: Path, value: Any) -> None:
    path.write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def enrich_route(
    client: HttpClient | None,
    analysis: dict[str, Any],
) -> tuple[
    dict[str, str],
    dict[str, list[dict[str, Any]]],
    dict[str, Any] | None,
    list[dict[str, Any]],
    list[str],
]:
    empty_nearby: dict[str, list[dict[str, Any]]] = {
        "peaks": [],
        "settlements": [],
        "parking_candidates": [],
        "water_candidates": [],
    }

    if client is None:
        return {}, empty_nearby, None, [], ["Online enrichment disabled"]

    midpoint = analysis["midpoint"]
    errors: list[str] = []
    reverse_result: dict[str, Any] | None = None
    location: dict[str, str] = {}
    nearby = empty_nearby
    wikipedia_articles: list[dict[str, Any]] = []

    try:
        reverse_result = nominatim_reverse(
            client,
            midpoint["lat"],
            midpoint["lon"],
        )
        location = location_from_nominatim(reverse_result)
    except Exception as exc:
        errors.append(f"Reverse geocoding failed: {exc}")

    try:
        overpass_response = overpass_nearby(
            client,
            midpoint["lat"],
            midpoint["lon"],
        )
        nearby = summarize_overpass(
            overpass_response,
            midpoint["lat"],
            midpoint["lon"],
        )
    except Exception as exc:
        errors.append(f"Nearby OSM lookup failed: {exc}")

    try:
        wikipedia_articles = wikipedia_geosearch(
            client,
            midpoint["lat"],
            midpoint["lon"],
        )
    except Exception as exc:
        errors.append(f"Wikipedia lookup failed: {exc}")

    return location, nearby, reverse_result, wikipedia_articles, errors


def import_one(
    *,
    gpx_path: Path,
    output: Path,
    client: HttpClient | None,
    source_label: str,
    rights_confirmed: bool,
    title: str | None = None,
    source_url: str | None = None,
) -> dict[str, Any]:
    existing = existing_destination(output, gpx_path)
    if existing is not None:
        metadata_path = existing / "metadata.json"
        metadata = json.loads(metadata_path.read_text(encoding="utf-8-sig")) if metadata_path.exists() else {}
        return {
            "source_file": str(gpx_path), "destination": str(existing),
            "slug": existing.name, "name": metadata.get("name", existing.name),
            "status": "skipped", "reason": "already imported",
        }

    parsed = parse_gpx(gpx_path)

    internal_name = (
        parsed.track_names[0]
        if len(parsed.track_names) == 1
        else gpx_path.stem
    )
    name = clean_text(title or internal_name, gpx_path.stem)
    desired_slug = slugify(name or gpx_path.stem)
    slug, destination = unique_destination(output, desired_slug, gpx_path)

    analysis = analyze_tracks(parsed.tracks)
    analysis["available_tracks"] = parsed.track_names
    analysis["waypoints"] = parsed.waypoints
    analysis["source_file"] = str(gpx_path)
    analysis["source_sha256"] = file_sha256(gpx_path)
    analysis["imported_at"] = utc_now_iso()
    analysis["suggested_name"] = name

    (
        location,
        nearby,
        reverse_result,
        wikipedia_articles,
        enrichment_errors,
    ) = enrich_route(client, analysis)

    analysis["nearby_osm"] = nearby
    analysis["nearby_wikipedia"] = wikipedia_articles
    analysis["enrichment_errors"] = enrichment_errors

    sources = build_source_links(
        analysis,
        reverse_result,
        wikipedia_articles,
    )

    if source_url:
        sources.insert(0, {"label": name, "url": source_url})

    metadata = create_metadata(
        slug=slug,
        name=name,
        analysis=analysis,
        location=location,
        nearby=nearby,
        sources=sources,
        source_label=source_label,
        rights_confirmed=rights_confirmed,
    )

    destination.mkdir(parents=True, exist_ok=False)
    shutil.copy2(gpx_path, destination / "route.gpx")
    write_json(destination / "metadata.json", metadata)
    write_json(destination / "generated.json", analysis)
    write_json(
        destination / "route.geojson",
        create_geojson(parsed.tracks, slug, name),
    )
    (destination / "REVIEW.md").write_text(
        create_review_markdown(
            source_path=gpx_path,
            metadata=metadata,
            generated=analysis,
        ),
        encoding="utf-8",
    )

    return {
        "source_file": str(gpx_path),
        "destination": str(destination),
        "slug": slug,
        "name": name,
        "status": "imported",
        "distance_km": analysis["distance_km"],
        "ascent_m": analysis["ascent_m"],
        "difficulty": metadata["physical_difficulty"],
        "region": metadata["region"],
        "mountain": metadata["mountain"],
        "warnings": analysis["warnings"],
        "enrichment_errors": enrichment_errors,
    }


def discover_gpx_files(input_path: Path) -> list[Path]:
    if input_path.is_file():
        if input_path.suffix.lower() != ".gpx":
            raise ValueError(f"Input file is not GPX: {input_path}")
        return [input_path]

    if not input_path.exists():
        raise ValueError(f"Input path does not exist: {input_path}")

    if not input_path.is_dir():
        raise ValueError(f"Input path is neither a file nor directory: {input_path}")

    return sorted(
        path
        for path in input_path.rglob("*")
        if path.is_file() and path.suffix.lower() == ".gpx"
    )


def write_review_index(output: Path, results: list[dict[str, Any]]) -> None:
    imported = [result for result in results if result["status"] == "imported"]
    skipped = [result for result in results if result["status"] == "skipped"]
    failed = [result for result in results if result["status"] == "failed"]

    markdown_lines = [
        "# GPX review index",
        "",
        f"Generated: {utc_now_iso()}",
        "",
        f"- Imported: **{len(imported)}**",
        f"- Already imported: **{len(skipped)}**",
        f"- Failed: **{len(failed)}**",
        "",
        "## Imported trails",
        "",
        "| Review | Distance | Ascent | Difficulty | Region | Warnings |",
        "|---|---:|---:|---|---|---:|",
    ]

    for result in imported:
        destination = Path(result["destination"])
        relative_review = destination.relative_to(output) / "REVIEW.md"
        warning_count = len(result.get("warnings", [])) + len(
            result.get("enrichment_errors", [])
        )
        markdown_lines.append(
            "| "
            + markdown_link(result["name"], relative_review.as_posix())
            + f" | {result['distance_km']} km"
            + f" | +{result['ascent_m']} m"
            + f" | {result['difficulty']}"
            + f" | {result.get('region') or '—'}"
            + f" | {warning_count} |"
        )

    markdown_lines.extend(["", "## Failed imports", ""])
    if failed:
        for result in failed:
            markdown_lines.append(
                f"- `{result['source_file']}` — {result['error']}"
            )
    else:
        markdown_lines.append("- None")

    markdown_lines.append("")
    (output / "REVIEW_INDEX.md").write_text(
        "\n".join(markdown_lines),
        encoding="utf-8",
    )

    with (output / "review-index.csv").open(
        "w",
        newline="",
        encoding="utf-8",
    ) as csv_file:
        writer = csv.DictWriter(
            csv_file,
            fieldnames=[
                "status",
                "name",
                "slug",
                "source_file",
                "destination",
                "distance_km",
                "ascent_m",
                "difficulty",
                "region",
                "mountain",
                "error",
            ],
        )
        writer.writeheader()
        for result in results:
            writer.writerow(
                {
                    key: result.get(key, "")
                    for key in writer.fieldnames
                }
            )

    write_json(
        output / "import-report.json",
        {
            "generated_at": utc_now_iso(),
            "imported_count": len(imported),
            "failed_count": len(failed),
            "results": results,
        },
    )


def move_processed_file(
    source: Path,
    input_root: Path,
    processed_root: Path,
) -> None:
    try:
        relative = source.relative_to(input_root)
    except ValueError:
        relative = Path(source.name)

    destination = processed_root / relative
    destination.parent.mkdir(parents=True, exist_ok=True)

    if destination.exists():
        suffix = hashlib.sha1(
            str(source.resolve()).encode("utf-8")
        ).hexdigest()[:8]
        destination = destination.with_name(
            f"{destination.stem}-{suffix}{destination.suffix}"
        )

    shutil.move(str(source), str(destination))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Recursively import GPX files into human-reviewable trail packages."
        )
    )
    parser.add_argument(
        "input",
        nargs="?",
        type=Path,
        default=DEFAULT_INPUT,
        help=f"GPX file or directory (default: {DEFAULT_INPUT})",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"Trail output directory (default: {DEFAULT_OUTPUT})",
    )
    parser.add_argument(
        "--processed",
        type=Path,
        default=DEFAULT_PROCESSED,
        help=f"Processed-file directory (default: {DEFAULT_PROCESSED})",
    )
    parser.add_argument(
        "--cache",
        type=Path,
        default=DEFAULT_CACHE,
        help=f"HTTP response cache (default: {DEFAULT_CACHE})",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Skip Nominatim, Overpass and Wikipedia enrichment",
    )
    parser.add_argument(
        "--move-processed",
        action="store_true",
        help=(
            "Move successfully imported source GPX files to --processed. "
            "Without this flag, originals remain untouched."
        ),
    )
    parser.add_argument(
        "--source-label",
        default="Owner-supplied GPX collection",
        help="Value written to metadata.source",
    )
    parser.add_argument(
        "--rights-confirmed",
        action="store_true",
        help=(
            "Set metadata.rights_confirmed=true for all imported files. "
            "Only use this when publication rights are actually confirmed."
        ),
    )
    parser.add_argument(
        "--user-agent",
        default="MacedoniaTrails/1.0 (+https://github.com/DimitarVelichkovski/macedonia-gpx)",
        help=(
            "Identifying User-Agent for public APIs. Replace the default "
            "contact address before large online imports."
        ),
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    try:
        files = discover_gpx_files(args.input)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    if not files:
        print(f"No GPX files found under {args.input}", file=sys.stderr)
        return 1

    args.output.mkdir(parents=True, exist_ok=True)

    client = None
    if not args.offline:
        client = HttpClient(
            cache_dir=args.cache,
            user_agent=args.user_agent,
        )

    print(f"Found {len(files)} GPX file(s) under {args.input}")
    results: list[dict[str, Any]] = []

    for index, gpx_path in enumerate(files, start=1):
        print(f"[{index}/{len(files)}] Importing {gpx_path}")
        try:
            result = import_one(
                gpx_path=gpx_path,
                output=args.output,
                client=client,
                source_label=args.source_label,
                rights_confirmed=args.rights_confirmed,
            )
            results.append(result)
            print(f"  -> {result['destination']}")

            if args.move_processed:
                move_processed_file(
                    gpx_path,
                    args.input if args.input.is_dir() else gpx_path.parent,
                    args.processed,
                )
        except Exception as exc:
            print(f"  FAILED: {exc}", file=sys.stderr)
            results.append(
                {
                    "source_file": str(gpx_path),
                    "status": "failed",
                    "error": str(exc),
                }
            )

    write_review_index(args.output, results)

    imported_count = sum(
        result["status"] == "imported" for result in results
    )
    skipped_count = sum(result["status"] == "skipped" for result in results)
    failed_count = sum(result["status"] == "failed" for result in results)

    print()
    print(f"Imported: {imported_count}")
    print(f"Skipped:  {skipped_count}")
    print(f"Failed:   {failed_count}")
    print(f"Review:   {args.output / 'REVIEW_INDEX.md'}")

    return 0 if failed_count == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
