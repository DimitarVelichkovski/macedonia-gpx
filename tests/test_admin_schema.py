import json
import sqlite3
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migrations" / "0001_admin.sql"


class AdminSchemaTests(unittest.TestCase):
    trail_id = "00000000-0000-4000-8000-000000000001"

    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript(MIGRATION.read_text(encoding="utf-8"))
        self.db.execute(
            "INSERT INTO users (login, role, invited_by) VALUES (?, 'reviewer', ?)",
            ("reviewer-one", "DimitarVelichkovski"),
        )
        self.db.execute(
            """INSERT INTO trails
               (id, slug, name, region, mountain, search_key, metadata_json, updated_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                self.trail_id,
                "sample-route",
                "Sample route",
                "Pelagonia",
                "Sample mountain",
                "sample route sample-route pelagonia sample mountain",
                json.dumps({"name": "Sample route", "winter_difficulty": "unknown"}),
                "DimitarVelichkovski",
            ),
        )

    def tearDown(self):
        self.db.close()

    def test_revision_update_is_compare_and_swap_and_audited(self):
        cursor = self.db.execute(
            """UPDATE trails SET metadata_json = ?, revision = revision + 1,
                      updated_by = ?, change_reason = ?
               WHERE id = ? AND revision = ?""",
            ('{"name":"Updated route"}', "reviewer-one", "corrected description", self.trail_id, 1),
        )
        self.assertEqual(cursor.rowcount, 1)

        stale = self.db.execute(
            """UPDATE trails SET metadata_json = ?, revision = revision + 1,
                      updated_by = ? WHERE id = ? AND revision = ?""",
            ('{"name":"Stale edit"}', "DimitarVelichkovski", self.trail_id, 1),
        )
        self.assertEqual(stale.rowcount, 0)
        row = self.db.execute("SELECT revision, metadata_json FROM trails WHERE id = ?", (self.trail_id,)).fetchone()
        self.assertEqual(row["revision"], 2)
        self.assertEqual(json.loads(row["metadata_json"])["name"], "Updated route")
        history = self.db.execute(
            "SELECT action, actor_login, note FROM trail_history WHERE trail_id = ?",
            (self.trail_id,),
        ).fetchone()
        self.assertEqual(tuple(history), ("metadata_updated", "reviewer-one", "corrected description"))

    def test_field_reviews_and_comments_are_in_history(self):
        self.db.execute(
            """INSERT INTO field_reviews
               (trail_id, field_name, status, sources_json, note, reviewer_login, value_json)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (self.trail_id, "name", "verified", "[]", "Checked with the route author.", "reviewer-one", '"Sample route"'),
        )
        self.db.execute(
            "INSERT INTO comments (trail_id, author_login, body) VALUES (?, ?, ?)",
            (self.trail_id, "reviewer-one", "Please confirm the trailhead source."),
        )
        events = self.db.execute(
            "SELECT action, actor_login FROM trail_history WHERE trail_id = ? ORDER BY id",
            (self.trail_id,),
        ).fetchall()
        self.assertEqual(
            [tuple(event) for event in events],
            [("field_review_added", "reviewer-one"), ("comment_added", "reviewer-one")],
        )

    def test_field_review_changes_invalidate_approval_and_stale_approval(self):
        self.db.execute(
            """INSERT INTO field_reviews
               (trail_id, field_name, status, sources_json, note, reviewer_login, value_json)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (self.trail_id, "name", "verified", "[]", "Checked.", "reviewer-one", '"Sample route"'),
        )
        self.assertEqual(
            self.db.execute("SELECT revision FROM trails WHERE id = ?", (self.trail_id,)).fetchone()["revision"],
            2,
        )

        self.db.execute(
            "UPDATE field_reviews SET status = 'needs_review', revision = revision + 1 WHERE trail_id = ? AND field_name = 'name'",
            (self.trail_id,),
        )
        stale_approval = self.db.execute(
            "UPDATE trails SET status = 'approved', revision = revision + 1 WHERE id = ? AND revision = 2",
            (self.trail_id,),
        )
        self.assertEqual(stale_approval.rowcount, 0)

        self.db.execute(
            "UPDATE trails SET status = 'approved', revision = revision + 1 WHERE id = ? AND revision = 3",
            (self.trail_id,),
        )
        self.db.execute(
            "UPDATE field_reviews SET status = 'verified', revision = revision + 1 WHERE trail_id = ? AND field_name = 'name'",
            (self.trail_id,),
        )
        trail = self.db.execute(
            "SELECT status, revision FROM trails WHERE id = ?",
            (self.trail_id,),
        ).fetchone()
        self.assertEqual((trail["status"], trail["revision"]), ("needs_review", 5))

    def test_database_rejects_publish_status_and_invalid_roles(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE trails SET status = 'published' WHERE id = ?", (self.trail_id,))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO users (login, role) VALUES ('outsider', 'publisher')")


if __name__ == "__main__":
    unittest.main()
