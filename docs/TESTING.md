# Manual acceptance
During Refinement agree reproducible cases, data and expected outcomes on the issue. Track Backlog → Refinement → Ready for development → In development → Code review → Ready for QA → In testing → Ready to merge → Done. Developers supply a clean build and preview. QA uses tester access only. Never use production writes, bypass, real private records or secrets as fixtures.

Run bash scripts/linux.sh setup on a clean checkout. Record logs with sensitive details removed. For each agreed case add the following comment to the issue. Failed cases need a separate linked bug, return to development and retest against a fresh SHA. Blocked cases remain open. Maintainer reviews results before acceptance. Record any agreed documentation-only functional exemption. No automatic merge or deployment.

~~~markdown
### Case ID / issue / tester / UTC date
- Build SHA and preview URL
- OS, browser version, device and viewport
- Prerequisites, permissions and fixture
- Numbered steps
- Expected result
- Actual result and sanitized evidence
- Pass / Fail / Blocked
- Bug link and affected cases
- Retest SHA, date, result and evidence
~~~

## Proposed #45 cases awaiting agreement
| ID | Procedure | Expected |
|---|---|---|
| F1 | Read active main rules as a non-bypass actor. Inspect a failed PR and a passing head. Never push to main. | PR and check required, failing merge blocked. Mark live rejection untested unless audit evidence exists. |
| F2 | Compare PR SHA with preview. Open unauthenticated, with each authorized tester and with an unlisted account. | Login redirect, both testers admitted, outsider denied. |
| F3 | Open root and refresh a deep link on desktop and phone. Search, filter, pan map, check attribution and download GPX. Compare bytes with public snapshot. | No broken assets, console errors or private data. |
| F4 | Inspect workflow events and hosting settings. Rebuild last approved SHA locally for both paths. | Explicit production gate, valid previous export, no deployment. |
| F5 | Compare artifact inventory against allowed public files. Check plan and usage screens without changing anything. | No drafts or credentials, free plans and sufficient remaining quota. |
