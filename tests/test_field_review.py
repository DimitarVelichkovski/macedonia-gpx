"""Exercise the local review API with synthetic private records and no network."""
import importlib.util
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import review_gui as desk
import trail_pilot


class ReviewTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.trails = Path(tmp.name) / "trails"
        store = patch.object(trail_pilot, "STORE", Path(tmp.name) / "pilot")
        store.start()
        self.addCleanup(store.stop)
        self.folder = self.trails / "sample"
        self.folder.mkdir(parents=True)
        self.meta = self.folder / "metadata.json"
        self.meta.write_text(json.dumps({
            "slug": "sample", "name": "Synthetic hill", "status": "needs_review",
            "rights_confirmed": False, "technical_difficulty": "unknown",
            "sources": [{"label": "OpenStreetMap route start", "url": "https://example.org/"}],
        }))
        (self.folder / "generated.json").write_text("{}")
        self.pilot = {
            "fields": {"name": "Test loop"},
            "sources": {"name": ["Map A"]},
            "uncertainty": {"name": "Confirm endpoint"},
        }
        for target, value in (("TRAILS", self.trails), ("load_result", Mock(return_value=self.pilot))):
            ctx = patch.object(desk, target, value)
            ctx.start()
            self.addCleanup(ctx.stop)

    def request(self, action, expected_status=200, *, auth="test", **data):
        handler = object.__new__(desk.ReviewHandler)
        handler.server = Mock(server_port=9876, authorization=b"test")
        handler.command = "PUT" if action == "save" else "POST"
        handler.path = "/api/trails/sample" + ("" if action == "save" else "/" + action)
        data.setdefault("revision", desk.trail_payload("sample")["revision"])
        body = json.dumps(data).encode()
        handler.headers = {"Content-Length": str(len(body)), "Host": "127.0.0.1:9876",
                           "Origin": "http://127.0.0.1:9876", "Authorization": auth}
        handler.rfile = io.BytesIO(body)
        handler.send_json = Mock()
        getattr(handler, "do_" + handler.command)()
        args = handler.send_json.call_args.args
        self.assertEqual(args[1] if len(args) > 1 else 200, expected_status)
        return args[0]

    def test_mismatched_slug_is_not_available_at_desk(self):
        self.meta.write_text(json.dumps({"slug": "../outside"}))
        with self.assertRaises(KeyError):
            desk.load_trail("sample")
        self.assertEqual(desk.list_payload(), [])

    def test_explicit_field_verification_is_private_and_invalidated_by_edits(self):
        before = self.meta.read_bytes()
        self.request("verify", 422, field="name", evidence=" ")
        self.request("verify", 422, field="technical_difficulty", evidence="missing")
        self.request("verify", 422, field="rights_confirmed", evidence="invalid")
        checked = self.request("verify", field="name", evidence="Field survey")
        self.assertEqual(self.meta.read_bytes(), before)
        self.assertEqual(checked["verified"]["name"]["references"], [])
        self.assertFalse(checked["metadata"]["rights_confirmed"])
        self.assertIn("publication rights", checked["missing"])
        self.request("approve", 422)
        result = self.request("save", parking="Unknown", sources=[])
        self.assertEqual(checked["verified"], result["verified"])
        self.assertTrue(json.loads(self.meta.read_text())["sources"])
        result = self.request("save", name="Changed")
        self.assertEqual(result["verified"], {})
        self.assertEqual(self.request("save", name="Synthetic hill")["verified"], {})
        self.assertEqual(json.loads((self.folder / "original-draft.json").read_text())["name"], "Synthetic hill")

    def test_track_change_invalidates_saved_review_and_pending_requests(self):
        checked = self.request("verify", field="name", evidence="Field survey")
        (self.folder / "route.gpx").write_text("different route")
        self.assertEqual(desk.trail_payload("sample")["verified"], {})
        self.request("save", 409, revision=checked["revision"], name="Changed")

    def test_refresh_is_scoped_and_never_overwrites_metadata(self):
        before = self.meta.read_bytes()
        checked = self.request("verify", field="name", evidence="Field survey")
        with patch.object(desk, "regenerate") as refresh:
            self.request("regenerate", 422, field="status")
            self.request("regenerate", 409, field="name", revision="stale")
            self.request("regenerate", 401, field="name", auth="no")
            refresh.assert_not_called()
            result = self.request("regenerate", field="name")
            refresh.assert_called_once_with("sample", "name", self.trails.parent)
            self.assertEqual(checked["verified"], result["verified"])
        self.assertEqual(self.meta.read_bytes(), before)
        self.assertEqual(self.request("unverify", field="name")["verified"], {})

    def test_draft_boundaries_and_stale_writes(self):
        self.request("save", 400, rights_confirmed="false")
        self.request("save", 409, revision="stale", rights_confirmed=True)
        self.request("archive")
        self.request("verify", 422, field="name", evidence="invalid")
        self.request("save", 409, name="edited")
        self.request("restore")
        metadata = json.loads(self.meta.read_text())
        metadata.update(status="published", verified_on="2024-01-01")
        self.meta.write_text(json.dumps(metadata))
        self.assertEqual(self.request("save")["metadata"]["status"], "published")
        result = self.request("save", name="Changed", status="published")
        self.assertEqual(result["metadata"]["status"], "needs_review")
        self.assertIsNone(result["metadata"]["verified_on"])
        self.assertFalse(result["metadata"]["rights_confirmed"])

    @unittest.skipUnless(importlib.util.find_spec("shapely"), "optional research dependencies")
    def test_only_requested_field_changes_in_real_pilot_cache(self):
        root = self.trails.parent
        (self.folder / "route.gpx").write_text("synthetic")
        trail_pilot.save(self.folder / "route.geojson", {
            "geometry": {"type": "LineString", "coordinates": [[21, 42, 100], [21.01, 42, 200]]},
        })
        trail_pilot.save(self.folder / "generated.json", {
            "distance_km": 1, "estimated_duration_hours": 1, "route_type_suggestion": "loop",
            "finish_gap_m": 0, "warnings": [],
        })
        box = {"type": "Polygon", "coordinates": [[[20, 41], [22, 41], [22, 43], [20, 43], [20, 41]]]}
        regions = ["Vardar", "East", "Southwest", "Southeast", "Pelagonia", "Polog", "Northeast", "Skopje"]
        trail_pilot.save(root / "cache/geo-index.json", [
            ["region", name, box, f"MK00{i}"] for i, name in enumerate(regions, 1)
        ])
        with patch.object(trail_pilot, "STORE", root / "private"), patch.object(
            desk, "load_result", trail_pilot.load_result
        ):
            from draft_routes import Index
            result = trail_pilot.compute(self.folder, Index(root), None)
            result["fields"]["name"] = "Saved estimate"
            trail_pilot.save(trail_pilot.STORE / "sample.json", result)
            trail_pilot.save(self.folder / "research-evidence.json", {
                "markings": {"value": "Blue", "url": "https://example.org/", "date": "2024-01-01"},
            })
            before = self.meta.read_bytes()
            updated = self.request("regenerate", field="markings")
            self.assertEqual(updated["pilot"]["fields"]["markings"], "Blue")
            self.assertEqual(updated["pilot"]["fields"]["name"], "Saved estimate")
            self.assertEqual(self.meta.read_bytes(), before)
            self.assertFalse(updated["verified"])
            self.request("save", markings="Blue")
            checked = self.request("verify", field="markings", evidence="Site visit")
            self.assertEqual(checked["verified"]["markings"]["claim"]["date"], "2024-01-01")
            self.assertFalse(checked["metadata"]["rights_confirmed"])
