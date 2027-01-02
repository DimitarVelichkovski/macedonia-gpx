# Macedonia GPX engineering
Start every task with .agents/engineering-coordinator.md and CONTRIBUTING.md. Explicitly open each applicable role file under .agents/ before its phase. These instructions apply to humans supervising agents as well.

Read [docs/ENGINEERING_KNOWLEDGE.md](docs/ENGINEERING_KNOWLEDGE.md) as the compact knowledge index. Open only linked sources, role files and already-available skills that apply; do not install skill packs or reread unchanged files. Search for existing implementations before adding logic. Update canonical docs only when work establishes validated, reusable knowledge.

| When | File |
|---|---|
| Refinement or product tradeoffs | product-owner.md |
| Data flow, contracts, infrastructure design | architect.md |
| Implementing or fixing tests | developer.md |
| Reviewing the diff independently | code-reviewer.md |
| Planning and verifying acceptance | qa-engineer.md |
| CI or hosting | devops.md |
| Permissions, input handling, data or dependencies | security-reviewer.md |
| Release or rollback planning | release-manager.md |

Read the full approved GitHub issue, comments and acceptance criteria first. Limit context to relevant files. Isolate each issue on a new feature branch from current main or document its stack. Never overwrite local changes. Run relevant checks and document omissions. Open a draft PR referencing the issue without closing it. Never commit or push to main, force push, merge, bypass CI, change protections or billing, enable paid services, publish trails or deploy production. Keep credentials, unpublished tracks and research out of logs, previews and Git. Stop affected work on uncertain rights or authorization.
