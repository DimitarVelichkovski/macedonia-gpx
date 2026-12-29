# National trail map (#24)

Regenerate the public catalogue with `python3 scripts/release.py --catalog-only` before previewing. The catalogue builder writes `public/trails/overview.json` alongside the downloads. Only published entries contribute names and two-dimensional lines. A single canvas renders the overview. The route page and GPX download retain full geometry.

Each segment keeps both endpoints, latitude and longitude extremes, and up to 120 evenly spaced point indices. The resulting lines are approximate, especially at high zoom. Use the detailed track for route inspection.

## Regression checks

- Run `npm test`. The offline fixture covers an empty library, 13 published routes plus two drafts, segment boundaries and extreme coordinates.
- On the static export, compare the map count to the manifest, confirm all routes fit and follow the OpenStreetMap attribution link. Check a phone viewport for overflow.
- In network tools, expect one overview request. Card thumbnails may request individual tracks as they approach the viewport. Open a detail page and check its full track.
- In a disposable fixture with no published entries, expect an empty message without a map request. Block the overview request on a populated fixture and expect a visible load error.

Rollback by reverting the UI and catalogue builder together and rebuilding the static export.
