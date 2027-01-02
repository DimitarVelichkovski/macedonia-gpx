# Ubuntu ticket queue

Use one trusted Ubuntu host with Python 3.10+, Git, Node 22.13+, gh, flock, systemd user services and a ChatGPT-authenticated Codex CLI supporting --ignore-user-config. The worker uses a separate public source checkout. No inbound server or paid API key is needed. Keep paid usage disabled. Only the controller makes GitHub writes. Codex runs with workspace-write, network disabled in the shell and no user config. Keep credentials in the OS store, do not add private data, and check local integrations before enabling.

## Install or upgrade

Run from the reviewed branch. Check the current job first. Stop the timer only if necessary, never interrupt active work. The installer refuses to overwrite a running worker and backs up the previous worker on upgrade. Retain any local isolation settings. Check gh auth status locally. The owner account needs repository write and Projects write access. If the classic CLI credential lacks project scope, run gh auth refresh -h github.com -s project and authorize personally. Never paste a token into an issue or chat.

```sh
python3 -m unittest discover -s tests -p 'test_codex_queue.py'
python3 scripts/codex_queue.py --check-access
python3 scripts/codex_queue.py
bash scripts/install-queue.sh
systemctl --user list-timers mk-gpx-queue.timer
journalctl --user -u mk-gpx-queue.service -n 20
```

The access check verifies board visibility and repository push permission. Actual writes require a live task. The default dry run lists the next eligible number and performs no model calls or remote writes. The service checks again two minutes after each exit while the laptop is awake, online and the user manager is running. No idle model calls. Active work consumes Codex allowance.

## Knowledge and quality

Each job reads `docs/ENGINEERING_KNOWLEDGE.md` first and follows only linked
docs and role files relevant to its issue. Search existing code and tests before
adding an implementation. For behavior changes, add a focused failing regression
test first when practical, then fix and verify; avoid unnecessary abstractions,
duplicate helpers and unrelated edits. Report exact commands/results and
omissions. Update canonical knowledge only for a validated reusable decision or
lesson; never turn a session transcript into project docs.

The worker's own review is not independent. Its draft PR requires a separate
human review, applicable checks and maintainer acceptance. The queue does not
perform QA acceptance, merge, or deploy. `.agents/`, the queue, and installer
remain outside the source allowlist and require manual review when changed.

## Approval and progression

1. Owner writes the issue and consolidates relevant decisions from comments into its body. Pick exactly one priority:p0, priority:p1 or priority:p2. Remove needs-refinement and blocked. Epics cannot run.
2. Set Ready for development in Project 2. Apply agent-ready as the owner last, reapplying it after edits. This authorizes automatic implementation and a public branch with a draft PR. Do not enqueue confidential work. The latest 100 label events must contain the owner's grant.
3. At each tick, skip claimed jobs and issues referenced by open PRs. Select the highest eligible priority, then the lowest issue number. Claim one job and move it to In development. Use a fresh public clone and personal identity. The editor job uses the pinned dashboard stack in #63. Other jobs use current main.
4. After a result, check source paths, file sizes, obvious secrets, approval, PR history and base. The controller sends only eligible changed source text to GitHub, creates a new agent/NUMBER ref without replacing any branch, opens a draft PR and moves the card to Code review. The controller removes agent-ready. Automated scans cannot guarantee the absence of private information. A branch push can trigger a protected Cloudflare preview.
5. The next tick selects new work without waiting for review. Verify checks and actual changes separately. Drafts do not imply tests passed. The remaining stages in DEVELOPMENT_WORKFLOW.md require human decisions. Never auto-merge, close issues, grant QA acceptance or dispatch production.

## Existing editor job

The first local-only worker has no automatic handoff. After it stops with state review, inspect 66/work, including untracked files, and 66/report.md privately. Verify the pinned base and confirm every file is safe for the public repository. Keep issue 66 in In development with its approval intact. To submit this result once without starting Codex again, run the following from the upgraded checkout.

```sh
python3 scripts/codex_queue.py --finish-editor
```

A draft against the dashboard branch requires #63 to remain open at its original head. Never silently rebase editor work. Inspect local edits if the base changed or the source policy blocks the result.

## Failure and recovery

Under ~/.local/share/macedonia-gpx-queue, NUMBER contains state, base, work, run.log and report.md when available. The handoff also records commit and pr. The controller posts a fixed failure summary on the affected issue, without raw logs, prompts or paths. A task-specific block leaves the card in development, removes agent-ready, retains files and allows another ticket next tick. Authentication, CLI errors including quota, unexpected changes, interrupted jobs and ambiguous writes pause the queue. If GitHub is unreachable, inspect the journal and local failure file. A stopped process may leave only the paused marker. Failures before a ticket is selected are journal-only. CI is separate from worker reporting.

```sh
systemctl --user disable --now mk-gpx-queue.timer
systemctl --user status mk-gpx-queue.service
```

Disabling the timer prevents new jobs. Removing a label does not abort an active process. Before recovery, inspect the local state and GitHub for an existing ref, PR or partial board change. Reconcile manually. Only move a numbered directory aside for a deliberate fresh retry after preserving all work. Restore the correct board stage and reauthorize. Remove paused only after resolving the failure, dry run and enable the timer again. Never delete work to retry.
