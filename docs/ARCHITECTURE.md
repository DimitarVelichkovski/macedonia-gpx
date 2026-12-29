# Architecture at b75567f
The Python importer reads local GPX, validates track points and generates measurements and GeoJSON. The local browser desk (review and scripts/review_gui.py) and terminal tools edit private metadata. Approval in this version sets local status to published. Keep the desk on loopback. Never serve data, caches, originals or research notes as website assets.

1. Keep source permissions and attribution with the private draft. A map match or estimated grade cannot grant permission. Review every field and inspect GPX extensions for private information.
2. scripts/prepare_release.py stages eligible records and filters metadata for release-data. Inspect the actual diff, including raw coordinates and source links, before any public commit. The snapshot is already public once pushed.
3. scripts/release.py validates the snapshot, rebuilds the published-only catalog and public/trails via scripts/build_catalog.py and supplies TRAIL_CATALOG_PATH to Next. Use the release pipeline for public builds. Local development can read a different catalog.
4. Next App Router and TypeScript generate static HTML. Leaflet renders maps client-side using public route files and external tiles. The verifier compares exported GPX and GeoJSON bytes, detail pages and links before ZIP packaging.

The static out directory is portable. GitHub Actions selects /macedonia-gpx. Cloudflare Pages builds at root. Keep GitHub Pages live until explicit migration approval. The chosen target is Cloudflare Pages Free on pages.dev with protected previews and zero recurring cost within quota. Monitor usage before builds. Keep Python review offline and any future submission storage outside the export.

Use Backlog → Refinement → Ready for development → In development → Code review → Ready for QA → In testing → Ready to merge → Done. A merge and a production release require separate decisions. Current main still deploys on push until #14 lands.
