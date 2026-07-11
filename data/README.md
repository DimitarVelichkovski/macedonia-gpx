# Trail data

- `incoming/`: GPX files awaiting review. Never published directly.
- `trails/<slug>/route.gpx`: the reviewed source file for one public trail.
- `trails/<slug>/metadata.json`: human-maintained facts and review state.
- `trails/<slug>/generated.json`: reproducible measurements from the importer.

Publication states are `incoming`, `imported`, `needs_review`, `verified`, and `published`.
