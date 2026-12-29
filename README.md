# Macedonia Trails

A curated, map-first catalog of hiking routes across North Macedonia. The site is a static Next.js export for GitHub Pages; trail data is prepared and reviewed locally before publication.

## Requirements

- Node.js 22.13 or newer
- Python 3.10 or newer (for GPX importing)

## Linux quick start

From a clean checkout with Git, Python 3.10+ and Node.js 22.13+ with npm, run

```bash
bash scripts/linux.sh setup
bash scripts/linux.sh preview
```

Setup installs the locked dependencies, runs offline tests and lint, validates the
committed routes, exports the site to `out/` and writes the route ZIP and SHA-256
file to `dist/`. Preview rebuilds and serves the public catalog at
<http://127.0.0.1:3000/>. Use Ctrl+C to stop it. For live code edits, run
`bash scripts/linux.sh dev`. Both use the committed public snapshot.

| Command | Result |
| --- | --- |
| `bash scripts/linux.sh check` | Check package versions, manifest, GPX hashes, coordinates, segments and distances with Python alone. |
| `bash scripts/linux.sh import` | Import GPX files from `data/incoming/` offline for private review. A file or folder argument is optional. |
| `bash scripts/linux.sh fetch ~/Downloads/trail-queue.json` | Fetch only the direct links you selected, cache valid GPX files and create private drafts with source pages. |
| `bash scripts/linux.sh review` | Open the local review desk at <http://127.0.0.1:8765/>. A new clone starts with an empty private library. |
| `bash scripts/linux.sh snapshot` | Merge locally approved trails into `release-data/`. Inspect the Git diff before committing. |
| `bash scripts/linux.sh release` | Rerun tests, lint, export checks and packaging without publishing. |

## Private Cloudflare admin preview

The in-progress dashboard is at
<https://feat-70-cloud-admin.macedonia-gpx.pages.dev/admin/> and is gated by
Cloudflare Access. The owner login requires a preview-only `ADMIN_PASSWORD`
secret with 32-256 characters. Set it in the Pages project settings; never put
the secret in Git or chat. The secret is not configured yet, so login and
online editing are not ready to test.

The dashboard supports private editing and review. Approval does not publish a
trail, and a public publishing action is not implemented. No trails have been
migrated; the R2 bucket is private. Individual reviewer invitations and sign-in
are disabled in owner-password mode.

A download queue is a JSON array. Each entry has a `title`, a source `page` and a
direct `gpx` URL. Use only sources that allow your intended download. For example,

```json
[{"title":"Bunec","page":"https://npmavrovo.mk/gpx","gpx":"https://npmavrovo.mk/sites/template/docs/78e6d2b21986b0e479bae3678eab2115.gpx"}]
```

The importer accepts direct HTTPS files on the hosts in `scripts/import_links.py`
and rejects redirects and files over 20 MiB. Reruns use the URL cache in
`data/cache/downloads/` and skip imported files. A partial failure returns a
nonzero exit code and keeps successful drafts. Review the actual course, dates,
conditions, hazards, source permissions and GPX contents before approving.
Downloaded files always start without publication rights confirmed.

## Release checks and publishing

Public builds use `release-data/trails` exclusively. Running a build refreshes
generated `public/trails` assets. Keep original files in the private data folders.
After importing, use the local review desk to confirm rights and approve trails.
The snapshot command preserves routes missing from a partial library. Removing
a published route requires a complete reviewed library and the explicit
`--replace` option. Always inspect the resulting files. An empty set of approvals
is rejected in both modes.

PRs run **Check and package trails** with read-only repository permissions.
The downloadable artifact includes the checked GPX and GeoJSON files, a
manifest and a separate SHA-256 checksum. Reviewers can verify it from the
directory containing the ZIP by running `sha256sum -c *.zip.sha256`.

Merging to `main` runs the Pages deployment. A GitHub Release is a separate
manual choice. In **Actions → Check and package trails → Run workflow**, choose
`main` and enter the exact new tag matching package.json, for example `v0.2.0`.
A blank tag runs checks only. The publish job requires a matching version, a
current main commit and a new tag. It never overwrites an existing release.

For a future version, use `npm version minor --no-git-tag-version` (or `patch`),
refresh the snapshot from approved local data or update just the manifest
version for a code-only change, then rerun the checks and review the diff.
Preview private drafts in the [private review desk](docs/PRIVATE_REVIEW.md).
Catalog generation requires a validated public snapshot.

## Windows release preparation

The release snapshot includes only trails that are marked `published` and have
publication rights confirmed. Your editable review library remains local.

```powershell
.\.python\python.exe scripts\prepare_release.py
.\.python\python.exe scripts\build_catalog.py --trails release-data\trails --output release-data\catalog.json --published-only --clean-public
$env:TRAIL_CATALOG_PATH = "release-data/catalog.json"
npm run build
```

GitHub Actions builds the committed snapshot in a clean checkout.

## Import incoming GPX files

```bash
PowerShell -ExecutionPolicy Bypass -File scripts/import.ps1 --offline
```

Existing imports are skipped. Open the private desk to see new drafts.
For suggestions on existing records, follow the [offline pilot](docs/TRAIL_PILOT.md).
Full enrichment requires explicit acceptance of the exact sample. The legacy
in-place network refresh is disabled to protect edits and route privacy.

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

The private review desk opens at `http://127.0.0.1:8765/`. Enter the temporary
password shown in its terminal and stop it with Ctrl+C. The route map and elevation profile stay offline.
See [private access and recovery](docs/PRIVATE_REVIEW.md) for owner-only HTTPS. Use **Add a new trail** to import and **Archive locally**
to hide an entry without deleting its GPX. Use the Archived filter to restore it.

#### Field review for the [offline pilot](docs/TRAIL_PILOT.md)

In the feature worktree, with `LIBRARY` pointing to the checkout containing
the private library, run the following. Omit `--data` to use this checkout.

```sh
PYTHONPATH="$LIBRARY/.python/geo" python3 scripts/review_gui.py --data "$LIBRARY/data"
```

The pilot filter selects the local sample. Review notes, source references,
dates, licence gaps and uncertainty before copying an estimate. Regeneration
needs the local geographic cache and Shapely 2. It refreshes one suggestion
and keeps saved values and field decisions. Refresh the pilot manifest before
considering batch acceptance after any regeneration.

1. Edit or copy a value and save. Only changed fields go to the selected
   library's metadata. The desk reads these files directly. Saves and imports
   no longer copy the whole library into public assets or rebuild the catalog.
   Use the separate snapshot and preview workflow for approved content.
2. Use **Verify saved field** with an observation or source. Missing fields
   cannot be verified. Treat all remaining values as unverified estimates.
   Check SAC against snow-free terrain and record winter hazards separately.
3. The private field-review.json beside metadata records the value, date,
   supporting evidence and uncertainty. Editing that value invalidates its
   approval. Changed route files invalidate prior field decisions. Reload
   after edits from another window. Use **Undo verification** to retract.
4. Confirm [rights and attribution](docs/TRAIL_SOURCES.md) separately. No
   field action grants publication rights, approves a trail or runs a batch.
   Whole-trail approval still requires an explicit local confirmation. This
   sets the existing snapshot eligibility status `published` without sending
   anything online. Editing an approved record returns it to review.

The desk saves the original draft privately on the first rename. Snapshot
staging rejects known original names from that file or the importer's
suggested name when found in the staged slug, public fields, links, GeoJSON
or GPX. This conservative check can reject shared words in legitimate names.
Review GPX metadata, track titles, descriptions, slugs, attribution and links
manually for aliases, translations and older records without original names.
Leave a flagged draft out of the snapshot until reviewed public-safe assets
and credits are available. Keep the private originals intact.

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
blocked while required facts, grade evidence or publication rights are missing.
Record evidence in the browser desk. Terminal edits stay in the private library.
Run `node --test tests/private_desk.mjs` alongside the Python suite to exercise
the queue and profile using a simulated mobile viewport.

See `data/README.md` and `data/trail.schema.json` for the review states and editable fields.
