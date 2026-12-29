# Cloudflare pilot evidence
Checks on 2026-12-29 (Skopje) against https://macedonia-gpx.pages.dev and snapshot b75567f. The dashboard evidence in #50 reports Workers Free and Teams Free Base with no invoices. A payment method is registered. Actual billable usage still needs a dashboard check. No plan changes are authorized. The selected free subdomain requires no purchase. #42 remains open.

- Read-only Pages inspection confirmed main, automatic production deployments disabled, all preview branches and out as output. Keep the existing pilot and GitHub Pages live.
- HTTPS GET with curl succeeded for the homepage and its root-relative CSS. Each of the nine direct trail pages linked the expected root GPX. All nine downloads matched the locally verified export byte for byte using cmp. A separate Python urllib homepage request returned 403. Investigate client-specific filtering before relying on that client.
- Local root export contained 145 files, largest about 1.6 MiB. Compare against [current Pages limits](https://developers.cloudflare.com/pages/platform/limits/). The clean build used only the public snapshot. Deployment-wide content inspection remains pending.
- #45 still needs browser evidence for map, filters, mobile layout, console and deep links, preview allow and deny tests, usage review, and maintainer acceptance. No migration or live rollback authorized.
