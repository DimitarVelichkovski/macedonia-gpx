#!/usr/bin/env python3
"""Refresh conservative public-data suggestions for existing review drafts."""
from __future__ import annotations
import argparse, json
from datetime import datetime, timezone
from pathlib import Path
from import_trails import HttpClient, build_source_links, create_metadata, enrich_route

def main()->int:
    parser=argparse.ArgumentParser(); parser.add_argument("--trails",type=Path,default=Path("data/trails")); parser.add_argument("--cache",type=Path,default=Path("data/cache/http")); parser.add_argument("--limit",type=int); args=parser.parse_args()
    client=HttpClient(args.cache,"MacedoniaTrails/1.0 (+https://github.com/DimitarVelichkovski/macedonia-gpx)")
    folders=[p for p in sorted(args.trails.iterdir()) if p.is_dir() and (p/"metadata.json").exists() and (p/"generated.json").exists()]
    updated=0
    for folder in folders:
        if args.limit is not None and updated>=args.limit: break
        metadata=json.loads((folder/"metadata.json").read_text(encoding="utf-8-sig"))
        if metadata.get("status")!="needs_review": continue
        generated=json.loads((folder/"generated.json").read_text(encoding="utf-8-sig"))
        if generated.get("public_enriched_at"): continue
        print(f"Enriching {folder.name}...")
        location,nearby,reverse,wikipedia,errors=enrich_route(client,generated)
        generated.update({"nearby_osm":nearby,"nearby_wikipedia":wikipedia,"enrichment_errors":errors})
        generated["public_enriched_at"]=datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        suggested=create_metadata(slug=metadata["slug"],name=metadata["name"],analysis=generated,location=location,nearby=nearby,sources=build_source_links(generated,reverse,wikipedia),source_label=metadata.get("source","Owner-supplied GPX collection"),rights_confirmed=bool(metadata.get("rights_confirmed")))
        for key in ("region","mountain","description","physical_difficulty","water","access","parking","hazards","recommended_seasons","sources","_suggested_location"):
            metadata[key]=suggested[key]
        (folder/"generated.json").write_text(json.dumps(generated,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        (folder/"metadata.json").write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        updated+=1
    print(f"Enriched {updated} review drafts"); return 0
if __name__=="__main__": raise SystemExit(main())
