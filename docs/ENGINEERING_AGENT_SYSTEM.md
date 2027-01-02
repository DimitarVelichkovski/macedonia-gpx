# Engineering agent system

## Existing system and boundaries

`AGENTS.md` selects role instructions in `.agents/`; `CONTRIBUTING.md` and
`docs/DEFINITION_OF_DONE.md` define delivery expectations. Project 2 and issue
bodies own live scope and status. `docs/DEVELOPMENT_WORKFLOW.md` owns stage
transitions. `docs/CODEX_QUEUE.md`, `scripts/codex_queue.py`, and
`tests/test_codex_queue.py` own the single-host scheduler, authorization,
isolation, state, recovery, and draft handoff. These sources overlap only where
the role map and Definition of Done point at the same gates; do not copy queue
commands or project decisions into role files.

The queue intentionally rejects changed files outside its source allowlist,
including `.agents/` and `scripts/codex_queue.py`. Treat agent policy, queue,
installer, and system-level changes as manual-review work; do not widen that
allowlist as part of ordinary issue execution.

## External practices evaluated

Evaluation is limited to primary repository documentation and license metadata.
No third-party code or script was installed or copied.

| Project | Evidence and license | Decision |
|---|---|---|
| [garrytan/gstack](https://github.com/garrytan/gstack) | README and skill docs at commit `14d48552b8962b9d8281d9c83514d410921a58ba`; repository license is MIT. It separates planning, review and evidence-bearing PR work, and includes a complexity audit. Its full toolset also installs hooks/scripts and offers merge/deploy flows. | Adopt focused diff review, test evidence and a simplicity check. Do not install its runtime, hooks, scripts or merge/deploy workflows. |
| [Lauren Tan's pstack](https://github.com/cursor/plugins/tree/a5edb84a705ff364f9892d4489bde657e4a99cfe/pstack) | Original `cursor/plugins` pstack README and `pstack/LICENSE` at commit `a5edb84a705ff364f9892d4489bde657e4a99cfe`; MIT, copyright Lauren Tan. It uses task playbooks and emphasizes reproducing, testing and verifying changes; it also supports broad model panels and autonomous/parallel shipping. | Adopt task-relevant playbooks and evidence-first verification as principles. Do not import its large skill tree, model routing, parallelism or auto-shipping. |
| [mattpocock/skills](https://github.com/mattpocock/skills) | README and skill docs at commit `558baad362af1352fb24c7998d758ba15ed8d581`; repository license is MIT. The docs describe composable, separately invoked skills, red-green-refactor TDD, and ADRs. | Adopt selective role/context loading and failing-test-first behavior changes. Do not install the skills collection or its installer. |
| [Andrej Karpathy's LLM Wiki idea](https://x.com/karpathy) | Treated as a knowledge-base pattern, not a software dependency. The public GitHub account/search did not identify an official LLM Wiki repository or code license during this audit; third-party implementations are not authoritative. | Keep a curated, source-linked Markdown index with explicit maintenance and privacy rules. Do not claim automatic knowledge extraction, install an LLM wiki, or treat third-party code as Karpathy's. |

## Project-specific operating choices

- Load `docs/ENGINEERING_KNOWLEDGE.md`, then only the applicable role and
  canonical docs. Search relevant code/tests for prior art before adding logic.
- For behavior changes, use red-green-refactor when practical: add a focused
  regression test, observe it fail, make the smallest fix, and rerun the test.
  Documentation-only edits do not need artificial tests.
- Review the diff for duplicate behavior, unnecessary abstractions, generated
  bulk, and scope drift. Run relevant security/privacy and public-export checks.
- A self-review by the implementing model is not independent review. The queue
  opens drafts only; a separate human review and maintainer acceptance are
  required before merge. No worker auto-merges or deploys production.
- Update canonical project knowledge only for validated, reusable decisions or
  lessons. Put task status and handover on the issue/PR; keep local logs and
  sensitive details private.
- The isolated Codex job remains network-disabled and does not start agents,
  access credentials, or call third-party services. Use deterministic local
  checks before adding another model or automation call.

## Measurement limits

The repository does not record per-task prompt, input-token, or output-token
usage. No reliable before/after token total is available, so this change makes
no quantified token-saving claim. Selective loading and the compact index are
process changes; measure actual usage only if an approved, privacy-safe metric
is later available.
