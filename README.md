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

## Import a GPX

```bash
python scripts/import_gpx.py path/to/route.gpx --name "Public trail name"
```

For a file containing several internal tracks, select one explicitly:

```bash
python scripts/import_gpx.py path/to/route.gpx --name "Public trail name" --track "Exact internal track name"
```

The importer creates `data/trails/<slug>/` with the original GPX, generated measurements, and human-maintained review metadata. It refuses to overwrite an existing trail. Review and complete `metadata.json`; only records explicitly marked `published` should enter the public catalog.

See `data/README.md` and `data/trail.schema.json` for the review states and editable fields.
