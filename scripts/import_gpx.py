#!/usr/bin/env python3
"""Import one GPX as one reviewable trail using only the Python standard library."""
from __future__ import annotations

import argparse, hashlib, json, math, re, shutil, sys
from pathlib import Path
from xml.etree import ElementTree as ET

EARTH_RADIUS_M = 6_371_008.8

for stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8")

def distance(a, b):
    lat1, lon1, _ = a; lat2, lon2, _ = b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2-p1, math.radians(lon2-lon1)
    h = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(h))

def slugify(value):
    readable = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return readable or f"trail-{hashlib.sha1(value.encode('utf-8')).hexdigest()[:8]}"

def parse(path, selected_track=None):
    root = ET.parse(path).getroot()
    ns = root.tag.split("}")[0].strip("{") if "}" in root.tag else ""
    q = lambda name: f"{{{ns}}}{name}" if ns else name
    tracks, waypoints = [], []
    track_names = []
    for trk in root.findall(q("trk")):
        name_node = trk.find(q("name"))
        track_name = name_node.text if name_node is not None else "Unnamed track"
        track_names.append(track_name)
        if selected_track and track_name != selected_track:
            continue
        segments = []
        for seg in trk.findall(q("trkseg")):
            points = []
            for pt in seg.findall(q("trkpt")):
                ele = pt.find(q("ele"))
                points.append((float(pt.attrib["lat"]), float(pt.attrib["lon"]), float(ele.text) if ele is not None else None))
            if points: segments.append(points)
        if segments: tracks.append(segments)
    for wpt in root.findall(q("wpt")):
        name = wpt.find(q("name"))
        waypoints.append({"lat": float(wpt.attrib["lat"]), "lon": float(wpt.attrib["lon"]), "name": name.text if name is not None else "Waypoint"})
    if selected_track and not tracks:
        raise ValueError(f"Track not found: {selected_track}. Available: {', '.join(track_names)}")
    return tracks, waypoints, track_names

def analyze(tracks):
    segments = [segment for track in tracks for segment in track]
    points = [point for segment in segments for point in segment]
    if len(points) < 2: raise ValueError("GPX needs at least two track points")
    total = sum(distance(a,b) for segment in segments for a,b in zip(segment, segment[1:]))
    elevations = [p[2] for p in points if p[2] is not None]
    gain = loss = 0.0
    for segment in segments:
        for a,b in zip(segment, segment[1:]):
            if a[2] is None or b[2] is None: continue
            delta = b[2]-a[2]
            if delta > 0: gain += delta
            else: loss -= delta
    finish_gap = distance(points[0], points[-1])
    warnings = []
    if len(tracks) != 1: warnings.append(f"Expected one track; found {len(tracks)}")
    if len(segments) != 1: warnings.append(f"Found {len(segments)} segments; manual review required")
    if len(elevations) != len(points): warnings.append("Some track points have no elevation")
    if elevations and max(elevations) == min(elevations): warnings.append("Elevation values are constant; elevation profile and ascent are unusable")
    return {"point_count":len(points), "track_count":len(tracks), "segment_count":len(segments), "distance_km":round(total/1000,2), "ascent_m":round(gain), "descent_m":round(loss), "elevation_min_m":round(min(elevations)) if elevations else None, "elevation_max_m":round(max(elevations)) if elevations else None, "start":{"lat":points[0][0],"lon":points[0][1]}, "finish":{"lat":points[-1][0],"lon":points[-1][1]}, "finish_gap_m":round(finish_gap), "route_type_suggestion":"loop" if finish_gap < 200 else "point_to_point", "warnings":warnings}

def main():
    parser = argparse.ArgumentParser(); parser.add_argument("gpx", type=Path); parser.add_argument("--name"); parser.add_argument("--track", help="Exact internal track name when a GPX contains several tracks"); parser.add_argument("--output", type=Path, default=Path("data/trails")); args = parser.parse_args()
    name = args.name or args.gpx.stem; slug = slugify(name); destination = args.output / slug
    if destination.exists(): raise SystemExit(f"Refusing to overwrite {destination}")
    tracks, waypoints, available_tracks = parse(args.gpx, args.track); generated = analyze(tracks); generated["waypoints"] = waypoints; generated["available_tracks"] = available_tracks; generated["selected_track"] = args.track or available_tracks[0]
    destination.mkdir(parents=True); shutil.copy2(args.gpx, destination / "route.gpx")
    metadata = {"slug":slug,"name":name,"status":"needs_review","region":"","mountain":"","description":"","physical_difficulty":"unknown","technical_difficulty":"unknown","water":"","access":"","parking":"","markings":"","hazards":[],"recommended_seasons":[],"source":"Local review GUI upload","rights_confirmed":False,"verified_on":None,"review_notes":"","sources":[]}
    (destination/"metadata.json").write_text(json.dumps(metadata,indent=2)+"\n",encoding="utf-8")
    (destination/"generated.json").write_text(json.dumps(generated,indent=2)+"\n",encoding="utf-8")
    coordinates = [[point[1], point[0], point[2]] for track in tracks for segment in track for point in segment]
    geojson = {"type":"Feature","properties":{"slug":slug,"name":name},"geometry":{"type":"LineString","coordinates":coordinates}}
    (destination/"route.geojson").write_text(json.dumps(geojson,separators=(",",":"))+"\n",encoding="utf-8")
    print(f"Imported {name} -> {destination}"); print(json.dumps(generated,indent=2))

if __name__ == "__main__": main()
