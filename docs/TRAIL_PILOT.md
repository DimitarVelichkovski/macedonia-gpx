# Offline trail preparation

Run from the feature worktree on Python 3.12 with Shapely 2 and GEOS 3.10+
available. The shared checkout already has a local package cache. Set
LIBRARY to the absolute path of the checkout containing private data.

```sh
export PYTHONPATH="$LIBRARY/.python/geo"
python3 -m unittest discover -s tests
python3 scripts/trail_pilot.py --data "$LIBRARY/data"
```

Reuse data/cache/geo-index.json. To rebuild only if necessary, the optional
scripts/geo_index.py needs osmium 4 and local data/cache/nuts.json (Eurostat
GISCO) and mk.osm.pbf (© OpenStreetMap contributors). Run that builder from
the library root. Retain dataset provenance, dates, usage terms and attribution
before redistributing any derived content. No network, AI calls or publication
are part of preparation. Do not use the older online research tool for this flow.

Selection uses existing midpoint summaries to cover each available statistical
region and then includes elevation gaps and a loop where possible. Only ten
full tracks enter the pilot. The region with the longest intersection wins
unless coverage is under 10%. Municipality and park crossings appear in notes.
Mountain aliases and park associations are hints. Settlement distance is from
the start within 12 km. Loop names repeat a mapped start after waypoints.
Other names require both endpoints. Leave unresolved names for local review.

SAC needs an explicit OSM sac_scale on at least 80 m of matching track within
15 m. The highest matched grade is tentative. Check parallel ways, partial
coverage and the hardest section. Snow, winter suitability and path markings
cannot be inferred from altitude, surface or visibility. Water and hut matches
give no assurance of availability. Verify estimated hours when elevation is
incomplete. Distances use an approximate local horizontal projection.

For sourced findings add a private research-evidence.json beside metadata.json.
Each field maps to an object containing value, url, date, license, attribution
and permission_evidence. Use lists for hazards and recommended_seasons and
strings for access, markings and winter_conditions. Dates refer to evidence,
not the date the program ran. See TRAIL_SOURCES.md.

Private results, claim links, original names and gap counts live in
~/.local/share/macedonia-gpx-agent/pilot/. Reuse requires matching track,
metadata, local evidence, code and geographic cache. Re-running preparation
can replace suggestions. It never edits source drafts or confers approval.
Review _pilot-report.json and each suggestion before accepting the method.
A field regeneration changes the result digest. Refresh the pilot before
acceptance. The report counts missing matches, including parks that may
legitimately be absent.

Only the maintainer may create _accepted.json there, after reviewing all ten,
with boolean accepted set to true and pilot_sha256 set to the current SHA-256
of _pilot.json. This is a local procedural gate, not identity authentication.
Only after that explicit decision may a separate run append --full to the
pilot command to prepare pending drafts. Never include this in an unattended
queue. Batch preparation grants no approval or publication rights.

## Duplicate review

Compare only the prepared set. Cache results against ordered IDs, geometry
files and comparison code. Exact and reversed matches compare projected
horizontal coordinates in recording order, ignoring altitude. Sample each
segment at intervals up to 30 m. Flag a near duplicate if at least 90% of
each recording lies within 25 m of the other. Flag partial overlap when
both share at least 200 m and the shared section covers 25% of either route.
Percentages show the two directional shares from smaller to larger.
Parallel paths and retraced sections can trigger false matches. Inspect
every candidate, keep legitimate variants and never delete originals.
