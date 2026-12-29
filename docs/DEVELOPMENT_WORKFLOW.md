# Workflow
Record the precise stage on the issue. Use the matching status on the Development board in Project 2. See [local queue](CODEX_QUEUE.md) for opt-in automation.

| Stage | Board | Exit condition |
|---|---|---|
| Backlog | Backlog | Identify need and epic |
| Refinement | Refinement | Agree scope, dependencies, risks and cases |
| Ready for development | Ready for development | Confirm authorization and estimate |
| In development | In development | Submit tested draft |
| Code review | Code review | Resolve findings and pass check |
| Ready for QA | Ready for QA | Supply preview and SHA |
| In testing | In testing | Attach evidence or return defects to development |
| Ready to merge | Ready to merge | Maintainer accepts reviewed SHA |
| Done | Done | Record merged work and follow-up |

Use independent reviewers where available. A separate review pass must examine the actual diff. Repeat affected checks after edits. Only documentation may skip functional QA by recorded maintainer agreement. Check current deployment triggers before merging and keep production dispatch manual.
