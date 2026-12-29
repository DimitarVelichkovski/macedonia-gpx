import fcntl
import json
from pathlib import Path
import sys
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
        with patch.object(q, "candidates", return_value=[1, 2]), patch.object(q, "approved", return_value=True), \
                patch.object(q, "execute", side_effect=RuntimeError) as execute:
            with self.assertRaises(RuntimeError):
                q.poll()
            q.poll()
            execute.assert_called_once()
            self.assertEqual((q.ROOT / "1/state").read_text(), "blocked")
