# Ubuntu ticket queue

Run once on the owner's laptop from the reviewed runner branch. Requires Python 3.10+, git, Node 22.13+, gh signed in to GitHub as DimitarVelichkovski and Codex CLI signed in via ChatGPT. Use the OS credential store. Use a trusted local profile without extra MCP servers, hooks, external tools or paid providers. Check usage and disable extra paid usage before enabling. Stop any old overnight runner first.

```sh
python3 scripts/codex_queue.py
bash scripts/install-queue.sh
systemctl --user list-timers mk-gpx-queue.timer
journalctl --user -u mk-gpx-queue.service -n 20
```

The installer copies the worker into ~/.local/share/macedonia-gpx-queue and enables one user timer. It starts after about ten seconds and polls two minutes after each job finishes while the user manager runs. Only run one host. Sleep, logout or loss of network can delay execution. No inbound port or GitHub Actions secret required. Idle polls use GitHub, not Codex. Active jobs consume Codex allowance.

## Queue contract

Use an owner-authored issue with one priority:p0, priority:p1 or priority:p2 label. Remove needs-refinement and blocked. Apply agent-ready as the owner only after agreeing scope. Priority alone never grants permission. Reapply agent-ready after edits. The latest 100 label events must contain the owner grant. Comments do not become model instructions. Check them manually before approval and consolidate relevant decisions in the body. Any open PR referencing the issue number blocks pickup. Existing local job directories prevent repeats. Highest priority first, then lowest issue number. The first editor job (#66) uses the pinned #63 snapshot, not an automatic merge. Other jobs use current main. Check dependencies before queueing.

## Local review and recovery

Each job uses a fresh public-source clone with the remote removed. Local work stays in NUMBER/work on agent/NUMBER. Check NUMBER/state, base, run.log, report.md and git status including untracked files. Treat reports as private. Review changes, tests and attribution before creating a draft PR manually. The worker never updates project fields, opens PRs or closes issues. Record transitions using DEVELOPMENT_WORKFLOW.md. Only move a merged issue to Done after confirming its scope and recording remaining QA separately.

```sh
systemctl --user disable --now mk-gpx-queue.timer
systemctl --user stop mk-gpx-queue.service
```

Disabling the timer prevents new jobs. Stopping the service interrupts active work. A failed, interrupted or quota-limited execution leaves a paused file and retains all work. With the timer stopped, inspect the numbered folder and move it aside only to deliberately retry. Remove the paused file only after recovery. Recheck the dry run, then use systemctl --user enable --now mk-gpx-queue.timer. Removing a label does not cancel an active job. No automatic publication, release, data import or remote editor activation.
