# Macedonia Trails

A curated, map-first catalog of hiking routes across North Macedonia. The site is a static Next.js export for GitHub Pages; trail data is prepared and reviewed locally before publication.

## Requirements

- Node.js 22.13 or newer
- Python 3.10 or newer (for GPX importing)

## Website

```bash
npm install
npm run dev
npm run build
```

The production site is written to `out/` and deployed by `.github/workflows/pages.yml`.

## Prepare a release

The release snapshot includes only trails that are marked `published` and have
publication rights confirmed. Your editable review library remains local.

```powershell
.\.python\python.exe scripts\prepare_release.py
.\.python\python.exe scripts\build_catalog.py --trails release-data\trails --output release-data\catalog.json --published-only --clean-public
$env:TRAIL_CATALOG_PATH = "release-data/catalog.json"
npm run build
```

GitHub Actions runs the same isolated catalog build, so saving another trail in
the local review desk cannot accidentally add it to an in-progress release.

## Import incoming GPX files

```bash
PowerShell -ExecutionPolicy Bypass -File scripts/import.ps1 --offline --rights-confirmed
```

The command is safe to rerun: already imported source files are skipped, existing curated metadata is preserved, and `data/catalog.json` plus public route assets are regenerated. Omit `--offline` to add cached OpenStreetMap, Nominatim and Wikipedia candidates.

Refresh public-data suggestions for already imported review drafts:

```powershell
.\.python\python.exe scripts\enrich_trails.py
.\.python\python.exe scripts\build_catalog.py
```

For a single file containing several internal tracks, use the lower-level importer:

```bash
python scripts/import_gpx.py path/to/route.gpx --name "Public trail name" --track "Exact internal track name"
```

## Optional paid AI research drafts

This is not required to build, browse, or review the catalog. Trail-specific
sources and human review remain the publication standard.

Set an OpenAI API key in your current terminal, then generate a small review batch:

```powershell
$env:OPENAI_API_KEY = "your-key"
.\.python\python.exe scripts\research_trails.py --limit 5
```

The assistant uses web search and writes `research-draft.json` beside each trail. It never changes `metadata.json`, never changes publication status, and never publishes automatically. Review evidence and copy only confirmed fields into metadata.

The importer creates `data/trails/<slug>/` with the original GPX, generated measurements, and human-maintained review metadata. It refuses to overwrite an existing trail. Review and complete `metadata.json`; only records explicitly marked `published` should enter the public catalog.

## Review and approve trails

### Browser review desk

Double-click `Start Trail Review.cmd`, or run:

```powershell
.\.python\python.exe scripts\review_gui.py
```

The private review desk opens at `http://127.0.0.1:8765/`. It provides a
searchable queue, previous/next navigation, the real GPX map, editable fields,
source management, an approval checklist, and Save/Approve controls. It binds
only to your computer, writes directly to the matching `metadata.json`, and
rebuilds the catalog after every save. Stop it with Ctrl+C in its terminal.

Use **Add a new trail** to upload a GPX and create a fresh review draft. Use
**Remove from catalog** to archive an unwanted trail without deleting its GPX;
the Archived filter lets you find and restore it later.

### Terminal reviewer

The terminal workflow remains available if you prefer it:

```powershell
# Show trails that still need review
.\.python\python.exe scripts\review_catalog.py list

# Show one trail and its approval checklist
.\.python\python.exe scripts\review_catalog.py show 28k-v3-003

# Walk through every editable field; Enter keeps the current value
.\.python\python.exe scripts\review_catalog.py edit 28k-v3-003

# Approve after all required fields and publication rights are confirmed
.\.python\python.exe scripts\review_catalog.py approve 28k-v3-003
```

The editor accepts readable comma-separated hazards and seasons, and lets you
replace source links with pages that actually describe the trail. Approval is
blocked while required facts or publication rights are missing. Every save and
approval automatically rebuilds `data/catalog.json`, so the local site refreshes.

See `data/README.md` and `data/trail.schema.json` for the review states and editable fields.
