# Contributing
Read AGENTS.md and docs/DEFINITION_OF_DONE.md. GitHub Issues and Project 2 hold requirements and status. Confirm scope, acceptance cases and permission before coding. See docs/DEVELOPMENT_WORKFLOW.md.

Fetch origin and run `git worktree add -b feat/123-search ../search origin/main` with the actual issue number and topic. Inspect existing behavior and tests first. Follow README for Linux setup. Keep TypeScript components under components and local Python tools under scripts. Include regression coverage with fixes.

Review `git diff --check`, stage specific paths, then inspect `git diff --cached` including generated files. Use conventional commits and PR titles such as `fix(map): fit published routes (#123)`. Push only the reviewed named feature ref after checking deployment triggers. Open a draft with Refs #123, evidence and limitations. Never include local datasets. Request independent review and maintainer acceptance before merge. Agents cannot merge. The maintainer controls exceptions without adding required GitHub approvals or bypassing checks.
