import fcntl
import json
from pathlib import Path
import sys
import subprocess
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import codex_queue as q


def issue(number, priority="priority:p0"):
    return dict(number=number, state="open", user={"login": q.OWNER},
                labels=[{"name": s} for s in ["agent-ready", priority]])


class QueueTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = patch.object(q, "ROOT", Path(tmp.name))
        root.start()
        self.addCleanup(root.stop)
        for name, value in [("board", "Ready for development"), ("submit", None), ("request", {})]:
            stub = patch.object(q, name, return_value=value)
            setattr(self, name, stub.start())
            self.addCleanup(stub.stop)

    def test_eligibility(self):
        for entry in [dict(issue(1), user={"login": "other"}), dict(issue(1), state="closed"),
                      dict(issue(1), pull_request={}), issue(1, "epic"), issue(1, "priority:p4"),
                      dict(issue(1), labels=[{"name": "priority:p0"}]),
                      dict(issue(1), labels=issue(1)["labels"] + [{"name": "priority:p1"}])]:
            self.assertIsNone(q.rank(entry))

    def test_order_and_existing_pr(self):
        with patch.object(q, "api", side_effect=[
            {"login": q.OWNER}, [issue(5, "priority:p1"), issue(3), issue(2), issue(4)],
            [{"title": "refs #2", "body": None}]]):
            self.assertEqual(q.candidates(), [3, 4, 5])

    def test_owner_label_and_edits(self):
        for who, edited, allowed in [(q.OWNER, None, True), ("other", None, False),
                                     (q.OWNER, "2026-12-29", False)]:
            event = dict(actor={"login": who}, label={"name": "agent-ready"}, createdAt="2026-12-28")
            item = dict(state="OPEN", author={"login": q.OWNER}, editor={"login": q.OWNER},
                        lastEditedAt=edited, timelineItems={"nodes": [event]},
                        labels={"nodes": issue(1)["labels"]})
            with patch.object(q, "output", return_value=json.dumps(dict(data=dict(repository=dict(issue=item))))):
                self.assertEqual(bool(q.approved(1)), allowed)

    @patch.object(q, "approved", return_value={"title": "demo"})
    @patch.object(q, "execute")
    def test_lock_dry_run_and_restart(self, execute, approved):
        with (q.ROOT / "lock").open("a") as lock, patch.object(q, "api") as api:
            fcntl.flock(lock, fcntl.LOCK_EX)
            q.poll()
            api.assert_not_called()
        with patch.object(q, "api", side_effect=[{"login": q.OWNER}, [issue(1)], []]*2
                          + [{"login": q.OWNER}, [issue(1)]]):
            q.poll(True)
            execute.assert_not_called()
            q.poll()
            q.poll()
            execute.assert_called_once()
            self.assertEqual((q.ROOT / "1/state").read_text(), "review")

    def test_failure_pauses_queue(self):
        with patch.object(q, "api", return_value={"login": q.OWNER}), \
                patch.object(q, "candidates", return_value=[1, 2]), patch.object(q, "approved", return_value=True), \
                patch.object(q, "execute", side_effect=RuntimeError) as execute:
            with self.assertRaises(RuntimeError):
                q.poll()
            q.poll()
            execute.assert_called_once()
            self.assertEqual((q.ROOT / "1/state").read_text(), "paused")

    def test_ticket_failure_report_and_next_tick(self):
        with patch.object(q, "approved", return_value={"title": "demo"}), \
                patch.object(q, "execute", side_effect=[q.TaskBlocked("PRIVATE"), None]) as execute, \
                patch.object(q, "api", side_effect=[
                    {"login": q.OWNER}, [issue(2), issue(1)], [], {"login": q.OWNER},
                    {"login": q.OWNER}, [issue(2), issue(1)], []]):
            q.poll()
            self.assertEqual((q.ROOT / "1/state").read_text(), "blocked")
            self.assertFalse((q.ROOT / "paused").exists())
            self.assertNotIn("PRIVATE", str(self.request.call_args_list))
            self.assertIn("issues/1/comments", self.request.call_args_list[0].args[0])
            q.poll()
            self.assertEqual([call.args[0] for call in execute.call_args_list], [1, 2])
            self.submit.assert_called_once()
            self.board.assert_any_call(2, "In development")

    def test_legacy_editor_never_restarts(self):
        job = q.ROOT / "66"
        job.mkdir()
        (job / "state").write_text("running")
        with patch.object(q, "execute") as execute, patch.object(q, "approved", return_value={"title": "demo"}):
            with self.assertRaises(RuntimeError):
                q.poll(finish=True)
            (job / "state").write_text("review")
            q.poll(finish=True)
            execute.assert_not_called()
            self.submit.assert_called_once()

    def test_skip_wrong_stage(self):
        self.board.return_value = "Code review"
        with patch.object(q, "candidates", return_value=[1]), patch.object(q, "approved", return_value=True):
            q.poll()
            self.submit.assert_not_called()
            self.assertFalse((q.ROOT / "1").exists())

    def test_worker_prompt_uses_knowledge_index_and_quality_gates(self):
        prompt = " ".join(q.task_prompt(72, {"title": "Quality", "body": "Acceptance"}).split())
        for expected in [
                "docs/ENGINEERING_KNOWLEDGE.md",
                "Search for existing code and tests",
                "failing regression test first",
                "smallest fix",
                "unnecessary abstractions",
                "privacy/security",
                "canonical project knowledge",
                "Do not reread unchanged files",
                "Use only already available, task-relevant skills",
                "Do not invoke subagents or other model calls",
                "not independent",
                "Acceptance"]:
            self.assertIn(expected, prompt)
        knowledge = Path(q.__file__).resolve().parents[1] / "docs/ENGINEERING_KNOWLEDGE.md"
        self.assertTrue(knowledge.is_file())
        self.assertLessEqual(len(knowledge.read_text().splitlines()), 60)


class HandoffTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.job = Path(tmp.name).resolve()
        self.work = self.job / "work"
        self.work.mkdir()
        self.git("init", "-q")
        self.git("-c", "user.name=Test", "-c", "user.email=test@example.org",
                 "commit", "-qm", "base", "--allow-empty")
        self.base = self.git("rev-parse", "HEAD")
        (self.job / "base").write_text(self.base)
        (self.work / "README.md").write_text("Public change")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.work, text=True).strip()

    def test_source_policy(self):
        self.assertEqual(q.changes(self.work, self.base)[0]["path"], "README.md")
        for path in ["secret.gpx", "run.log", ".env", "report.md", "private.json"]:
            file = self.work / path
            file.write_text("private")
            with self.assertRaises(q.TaskBlocked):
                q.changes(self.work, self.base)
            file.unlink()
        readme = self.work / "README.md"
        readme.write_text("github_pat_example")
        with self.assertRaises(q.TaskBlocked):
            q.changes(self.work, self.base)
        readme.unlink()
        readme.symlink_to(self.job / "base")
        with self.assertRaises(q.TaskBlocked):
            q.changes(self.work, self.base)

    @patch.object(q, "request")
    def test_status_guard(self, request):
        project = {"id": "P", "field": {"id": "F", "options": [
            {"name": "In development", "id": "D"}]}}
        card = {"id": "I", "project": {"id": "P"}, "fieldValueByName": {"name": "Ready for development"}}
        data = {"user": {"projectV2": project},
                "repository": {"issue": {"projectItems": {"nodes": [card]}}}}
        request.side_effect = [{"data": data}, {"data": {"updateProjectV2ItemFieldValue": {
            "projectV2Item": {"id": "I"}}}}, {"data": data}]
        q.board(99, "In development")
        self.assertEqual(request.call_args.args[1]["variables"]["input"]["value"], {"singleSelectOptionId": "D"})
        with self.assertRaises(RuntimeError):
            q.board(99, "Code review")

    @patch.object(q, "approved", return_value={"title": "demo"})
    @patch.object(q, "board", return_value="In development")
    @patch.object(q, "api")
    @patch.object(q, "request")
    def test_draft_only(self, request, api, board, approved):
        api.side_effect = [{"login": q.OWNER}, {"sha": self.base}, []]
        request.side_effect = [{"sha": "tree"}, {"sha": "commit"}, {}, {"number": 100}, {}]
        q.submit(99, self.job, {"title": "demo"})
        calls = request.call_args_list
        self.assertEqual(calls[2].args[1]["ref"], "refs/heads/agent/99")
        self.assertTrue(calls[3].args[1]["draft"])
        self.assertEqual(calls[3].args[1]["base"], "main")
        self.assertIn("self-review is not independent", calls[3].args[1]["body"])
        self.assertIn("human review", calls[3].args[1]["body"])
        self.assertEqual((self.job / "pr").read_text(), "100")
        board.assert_called_with(99, "Code review")
        self.assertEqual(calls[4].kwargs["method"], "DELETE")
        api.side_effect = [{"login": q.OWNER}, {"sha": self.base}, [{"number": 100}]]
        with self.assertRaises(RuntimeError):
            q.submit(99, self.job, {"title": "demo"})
        self.assertEqual(request.call_count, 5)
