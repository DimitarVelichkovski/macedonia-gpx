"""Only disposable data and an ephemeral loopback listener."""
from contextlib import contextmanager
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import review_gui as desk
import trail_pilot
from import_trails import analyze_tracks, create_geojson, parse_gpx


class DeskTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        self.folder = self.data / "trails/sample"
        self.folder.mkdir(parents=True)
        for module, key, value in (
            (desk, "TRAILS", self.folder.parent),
            (trail_pilot, "STORE", self.data / "pilot"),
        ):
            ctx = patch.object(module, key, value)
            ctx.start()
            self.addCleanup(ctx.stop)
        self.meta = self.folder / "metadata.json"
        self.meta.write_text(json.dumps(dict(
            name="Example", slug="sample", status="needs_review", region="Test", mountain="Peak",
            description="Walk", water="None", access="Road", parking="None", markings="Blue",
            physical_difficulty="easy", technical_difficulty="T1", winter_conditions="Ice",
            rights_confirmed=True, license="unknown", permission_evidence="My own recording",
            source_date="2026-01-01")))
        path = self.folder / "route.gpx"
        path.write_text('<gpx><trk><trkseg><trkpt lat="41" lon="21"><ele>300</ele></trkpt>'
                        '<trkpt lat="41.01" lon="21"><ele>550</ele></trkpt>'
                        '<trkpt lat="41" lon="21"><ele>300</ele></trkpt></trkseg></trk></gpx>')
        tracks = parse_gpx(path).tracks
        (self.folder / "generated.json").write_text('{"route_type_suggestion":"loop"}')
        (self.folder / "route.geojson").write_text(json.dumps(create_geojson(tracks, "sample", "Example")))
        self.headers = {"Host": "desk.example.ts.net", "Origin": "https://desk.example.ts.net",
                        "Tailscale-User-Login": "owner@example.test", "Authorization": "synthetic"}

    @contextmanager
    def running(self, password=b"synthetic"):
        with desk.ThreadingHTTPServer(("127.0.0.1", 0), desk.ReviewHandler) as server:
            server.serve_host = self.headers["Host"]
            server.owner = self.headers["Tailscale-User-Login"]
            server.authorization = password
            self.port = server.server_port
            thread = Thread(target=server.serve_forever, args=(0.02,))
            thread.start()
            try:
                yield
            finally:
                server.shutdown()
                thread.join()

    def request(self, path="/api/trails/sample", status=200, method="GET", headers=None, **body):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            conn.request(method, path, json.dumps(body), self.headers if headers is None else headers)
            response = conn.getresponse()
            self.assertEqual(response.status, status)
            raw = response.read()
            if response.getheader("Content-Type", "").startswith("application/json"):
                return json.loads(raw)
        finally:
            conn.close()

    def test_all_drafts_even_with_stale_or_absent_pilot(self):
        archive = self.folder.parent / "other"
        shutil.copytree(self.folder, archive)
        (archive / "metadata.json").write_text(json.dumps(dict(
            slug="other", status="archived", name="Archived")))
        manifest = trail_pilot.STORE / "_pilot.json"
        trail_pilot.save(manifest, {"sample": {"sample": "hash"}, "root": str(self.data)})
        self.assertEqual([t["pilot"] for t in desk.list_payload()], [True, False])
        manifest.write_text("{")
        self.assertEqual([t["pilot"] for t in desk.list_payload()], [False, False])
        with patch.object(desk, "TRAILS", self.data / "pilot"):
            self.assertEqual(desk.list_payload(), [])

    def test_boundaries(self):
        with self.running():
            for name in self.headers:
                for value in ("wrong", None):
                    headers = self.headers.copy()
                    if value:
                        headers[name] = value
                    else:
                        del headers[name]
                    self.request(method="PUT", headers=headers, status=401 if name == "Authorization" else 403)
            for path in ("/api/trails", "/routes/sample.gpx", "/routes/sample.geojson"):
                self.request(path, 401, headers={**self.headers, "Authorization": "wrong"})
                self.request(path, 403, headers={**self.headers, "Tailscale-User-Login": "other"})
            self.request("/api/trails/import", 403, "POST")
            self.request("/api/trails/..%2Fsample", 404)
            self.assertFalse((self.data / "review-backups").exists())

    def test_persistence_and_recovery(self):
        with self.running():
            original = self.request()
            stats = original["generated"]
            self.assertEqual(stats["route_type_suggestion"], "out_and_back")
            self.assertEqual(stats["descent_m"], 250)
            self.assertGreater(stats["mean_absolute_grade_percent"], 15)
            self.assertEqual(original["metadata"]["technical_difficulty"], "T1")
            revision = original["revision"]
            with patch.object(desk, "backup", side_effect=OSError()):
                self.request(method="PUT", status=500, revision=revision, name="Lost")
            self.assertEqual(self.request()["revision"], revision)
            self.request(method="PUT", revision=revision, review_notes="Persist")
            self.request(method="PUT", status=409, revision=revision, review_notes="Oops")
        with self.running(b"rotated"):
            self.request(status=401)
            self.headers["Authorization"] = "rotated"
            self.assertEqual(self.request()["metadata"]["review_notes"], "Persist")
        completed, = (self.data / "review-backups").glob("*/complete")
        shutil.copyfile(completed.parent / "metadata.json", self.meta)
        self.assertEqual(desk.trail_payload("sample"), original)

    def test_nonpilot_approval_and_restore(self):
        with self.running():
            listing = self.request("/api/trails")
            self.assertFalse(listing["allowImport"])
            self.assertEqual(len(listing["trails"]), 1)
            self.assertFalse(listing["trails"][0]["pilot"])
            def act(action, status=200, **data):
                return self.request("/api/trails/sample/" + action, status, "POST",
                                    revision=self.request()["revision"], **data)
            act("approve", 422)
            for field in ("physical_difficulty", "technical_difficulty"):
                act("verify", field=field, evidence="Survey")
            self.assertIn("supported licence", act("approve", 422)["missing"])
            self.request(method="PUT", revision=self.request()["revision"], license="own work")
            approved = act("approve")
            self.assertEqual(approved["metadata"]["status"], "published")
            self.assertEqual(act("archive")["metadata"]["status"], "archived")
            self.assertEqual(act("restore")["metadata"]["status"], "needs_review")
            self.assertEqual(self.request()["verified"], approved["verified"])

    def test_mismatched_map_blocks_approval(self):
        path = self.folder / "route.geojson"
        feature = json.loads(path.read_text())
        feature["geometry"]["coordinates"][0][0] += 0.1
        path.write_text(json.dumps(feature))
        with self.running():
            self.assertIn("readable GPX and matching map geometry", self.request()["missing"])

    def test_shape_and_gradient(self):
        a, b, c = (41, 21, 0), (41.01, 21, 0), (41, 21.01, 0)
        self.assertEqual(analyze_tracks([[[a, b, c, a]]])["route_type_suggestion"], "loop")
        gentle = [(41 + i / 10000, 21, 20 - i) for i in range(21)]
        self.assertEqual(analyze_tracks([[gentle]])["descent_m"], 20)
        flat = analyze_tracks([[[a, b]]])
        downhill = analyze_tracks([[[(41, 21, 600), b]]])
        self.assertEqual(flat["route_type_suggestion"], "point_to_point")
        self.assertGreater(downhill["estimated_duration_hours"], flat["estimated_duration_hours"] + 0.5)

    def test_mobile_layout_contract(self):
        ui = (desk.UI / "index.html").read_text()
        css = (desk.UI / "review.css").read_text()
        self.assertIn("width=device-width", ui)
        self.assertIn('id="profile"', ui)
        self.assertIn('id="next"', ui)
        mobile = css.split("@media(max-width:760px)")[-1]
        self.assertIn("min-height:44px", mobile)
        self.assertIn("safe-area-inset-bottom", mobile)
        self.assertIn("grid-template-columns:minmax(0,1fr)", mobile)
