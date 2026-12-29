# Private previews
The existing Cloudflare Git integration builds all non-production branches automatically. No additional token, Action or upload is needed. Only push reviewed public-safe commits. Access guards preview browsing, while Git history and build logs have their own visibility. Never commit private originals, caches, draft metadata or secrets.

1. Confirm main production auto-deploy is off, wildcard preview Access is on, and the Free account has build capacity. Check [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) before batches. Free allows one concurrent build and 500 per month. Queue builds and pause on exhaustion.
2. Push a named feature branch. Find the immutable deployment in the Cloudflare Pages check, compare its commit to the PR head and attach both to QA evidence. Build with Node 22 and bash scripts/linux.sh setup. Only out is served, at root. Do not set GITHUB_ACTIONS here.
3. In a fresh browser verify Access login on both immutable and branch URLs including a direct GPX link. Confirm both authorized testers can authenticate and an unlisted identity cannot. Never post emails or login query strings. Stop testing and notify the maintainer if a preview is open.
4. Check CSS, JS, map, deep links and GPX against the public snapshot. Recheck after every SHA change. A green preview does not authorize a release.

## Evidence
PR #52, 0acca5b7ddb3b1d9ac7c0f705c8c4e6d7d53ca4a produced https://0007e179.macedonia-gpx.pages.dev automatically. Cloudflare reported success. An unauthenticated HEAD returned HTTP 302 to Access. Account authentication tests remain pending.
