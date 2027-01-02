# Engineering knowledge index

This is the compact entry point, not a second specification. Keep each decision
in one canonical document and link it here instead of copying whole sections.
Open this file first, then follow only the sources relevant to the task. Reuse
already-read files within a task instead of rereading unchanged context.

## Canonical sources

| Topic | Source of truth |
|---|---|
| Architecture and public/private data flow | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Product goals and tradeoffs | [PRODUCT_VISION.md](PRODUCT_VISION.md), approved issue body |
| Trail sourcing and publication evidence | [TRAIL_SOURCES.md](TRAIL_SOURCES.md), [PRIVATE_REVIEW.md](PRIVATE_REVIEW.md) |
| Build, tests and regression checks | [TESTING.md](TESTING.md), [DEFINITION_OF_DONE.md](DEFINITION_OF_DONE.md) |
| Agent roles and issue stages | [../AGENTS.md](../AGENTS.md), [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) |
| Automated Codex queue and recovery | [CODEX_QUEUE.md](CODEX_QUEUE.md), `scripts/codex_queue.py`, `tests/test_codex_queue.py` |
| Agent-system research and adoption decisions | [ENGINEERING_AGENT_SYSTEM.md](ENGINEERING_AGENT_SYSTEM.md) |

## Durable decisions and lessons

- Public output is generated from reviewed `release-data`; private `data/`,
  source research and working drafts must not enter the static export.
- Trail review, permission evidence and public release are separate checks.
  Never infer publication rights or dispatch production from an agent task.
- The unattended queue runs one owner-authorized task in a fresh checkout with
  Codex network access disabled. It creates a draft only; human review and
  production authorization remain separate.
- `.agents/` and queue implementation changes are intentionally not eligible
  for automatic source submission; review agent-policy edits manually.
- On a queue failure or quota pause, preserve the numbered local job directory,
  inspect remote refs/PRs and reconcile before retrying. Never delete or
  automatically rerun a partially completed task.
- `bash scripts/linux.sh setup` is the documented broad local check. Use the
  narrowest relevant test first, then the documented release check when the
  change affects packaging or public output.

## Updating knowledge and handing work over

1. Search this index and the linked source docs before recording a decision or
   adding a helper. Fix the canonical source; add an index row only if needed.
2. Record only validated, reusable decisions, fixes or lessons. Do not write a
   session diary, copy generated explanations, or duplicate current issue state.
3. Keep active task state on its GitHub issue/PR. A useful handover names the
   branch and head SHA, changed behavior, exact checks and results, omissions,
   blocker, next action, and safe rollback/recovery path.
4. Queue logs, prompts, local paths, private tracks, credentials and personal
   session details stay in the owner-only local job directory, never in GitHub
   or this index.
5. For recovery, follow [CODEX_QUEUE.md](CODEX_QUEUE.md) and preserve all
   existing work before reconciling state. A new session must inspect status
   and the issue/PR before acting; it must not assume a prior handover succeeded.
