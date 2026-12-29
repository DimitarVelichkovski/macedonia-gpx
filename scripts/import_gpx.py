#!/usr/bin/env python3
"""Import one GPX as one reviewable trail using only the Python standard library."""
from __future__ import annotations

import argparse, hashlib, json, re, shutil, sys
from pathlib import Path
from xml.etree import ElementTree as ET

from import_trails import analyze_tracks as analyze, create_geojson

for stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8")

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

def main():
    parser = argparse.ArgumentParser(); parser.add_argument("gpx", type=Path); parser.add_argument("--name"); parser.add_argument("--track", help="Exact internal track name when a GPX contains several tracks"); parser.add_argument("--output", type=Path, default=Path("data/trails")); args = parser.parse_args()
    name = args.name or args.gpx.stem; slug = slugify(name); destination = args.output / slug
    if destination.exists(): raise SystemExit(f"Refusing to overwrite {destination}")
    tracks, waypoints, available_tracks = parse(args.gpx, args.track); generated = analyze(tracks); generated["waypoints"] = waypoints; generated["available_tracks"] = available_tracks; generated["selected_track"] = args.track or available_tracks[0]
    destination.mkdir(parents=True); shutil.copy2(args.gpx, destination / "route.gpx")
    metadata = {"slug":slug,"name":name,"status":"needs_review","region":"","mountain":"","description":"","physical_difficulty":"unknown","technical_difficulty":"unknown","water":"","access":"","parking":"","markings":"","hazards":[],"recommended_seasons":[],"source":"Local review GUI upload","rights_confirmed":False,"verified_on":None,"review_notes":"","sources":[]}
    (destination/"metadata.json").write_text(json.dumps(metadata,indent=2)+"\n",encoding="utf-8")
    (destination/"generated.json").write_text(json.dumps(generated,indent=2)+"\n",encoding="utf-8")
    geojson = create_geojson(tracks, slug, name)
    (destination/"route.geojson").write_text(json.dumps(geojson,separators=(",",":"))+"\n",encoding="utf-8")
    print(f"Imported {name} -> {destination}"); print(json.dumps(generated,indent=2))

if __name__ == "__main__": main()
