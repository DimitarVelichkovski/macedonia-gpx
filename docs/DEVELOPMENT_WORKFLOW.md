# Workflow
Record the precise stage on the issue. Map it to existing Project statuses until the board gains dedicated stages.

| Stage | Board | Exit condition |
|---|---|---|
| Backlog | Todo | Identify need and epic |
| Refinement | Todo | Agree scope, dependencies, risks and cases |
| Ready for development | Todo | Confirm authorization and estimate |
| In development | In Progress | Submit tested draft |
| Code review | In Progress | Resolve findings and pass check |
| Ready for QA | In Progress | Supply preview and SHA |
| In testing | In Progress | Attach evidence or return defects to development |
| Ready to merge | In Progress | Maintainer accepts reviewed SHA |
| Done | Done | Record merged work and follow-up |

Use independent reviewers where available. A separate review pass must examine the actual diff. Repeat affected checks after edits. Only documentation may skip functional QA by recorded maintainer agreement. Check current deployment triggers before merging since main currently publishes GitHub Pages.
