import hashlib
import importlib.util
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import trail_pilot as pilot


class PilotTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        store = patch.object(pilot, "STORE", self.root / "private")
        store.start()
        self.addCleanup(store.stop)

    def test_no_implicit_batch_on_missing_acceptance(self):
        with self.assertRaisesRegex(ValueError, "acceptance"):
            pilot.run(self.root, True)

    def test_changed_inputs_or_results_reject_exact_manifest_before_batch(self):
        pilot.save(self.root / "cache/geo-index.json", [])
        version = pilot.pilot_version(self.root)
        sample = {}
        for index in range(10):
            slug = f"sample-{index}"
            folder = self.root / "trails" / slug
            pilot.save(folder / "metadata.json", {"status": "needs_review"})
            pilot.save(folder / "route.geojson", {})
            (folder / "route.gpx").write_text("fixture")
            result = pilot.STORE / (slug + ".json")
            pilot.save(result, {"identity": pilot.identity(folder),
                                "cache_key": pilot.input_key(folder, version)})
            sample[slug] = pilot.digest([result])
        manifest = pilot.STORE / "_pilot.json"
        pilot.save(manifest, {"version": version, "root": str(self.root), "sample": sample})
        pilot.save(pilot.STORE / "_accepted.json", {
            "accepted": True, "pilot_sha256": hashlib.sha256(manifest.read_bytes()).hexdigest()
        })
        for path in (folder / "metadata.json", folder / "route.gpx", result, manifest):
            with self.subTest(path=path.name):
                original = path.read_bytes()
                path.write_bytes(original + b" ")
                with self.assertRaisesRegex(ValueError, "stale"):
                    pilot.run(self.root, True)
                path.write_bytes(original)
                self.assertFalse((pilot.STORE / "_batch-report.json").exists())

    def test_path_and_fingerprint(self):
        with self.assertRaises(ValueError):
            pilot.load_result("../bad", self.root)
        folder = self.root / "trails/test"
        folder.mkdir(parents=True)
        (folder / "route.geojson").write_text("{}")
        (folder / "route.gpx").write_text("old")
        pilot.save(pilot.STORE / "test.json", {"identity": pilot.identity(folder)})
        self.assertIsNotNone(pilot.load_result("test", self.root))
        (folder / "route.gpx").write_text("new")
        self.assertIsNone(pilot.load_result("test", self.root))

    @unittest.skipUnless(importlib.util.find_spec("shapely"), "optional research dependencies")
    def test_pilot_and_full_gate(self):
        with self.assertRaisesRegex(ValueError, "acceptance"):
            pilot.run(self.root, True)
        box = {"type": "Polygon", "coordinates": [[[20, 41], [22, 41], [22, 43], [20, 43], [20, 41]]]}
        regions = ["Vardar", "East", "Southwest", "Southeast", "Pelagonia", "Polog", "Northeast", "Skopje"]
        rows = [["region", name, box, f"MK00{i}"] for i, name in enumerate(regions, 1)]
        pilot.save(self.root / "cache/geo-index.json", rows)
        for n in range(11):
            folder = self.root / f"trails/sample-{n}"
            pilot.save(folder / "metadata.json", {"status": "needs_review", "name": "Initial"})
            pilot.save(
                folder / "generated.json",
                {
                    "midpoint": {"lon": 21, "lat": 42},
                    "distance_km": 1,
                    "estimated_duration_hours": 2,
                    "route_type_suggestion": "loop",
                    "finish_gap_m": 0,
                    "warnings": [],
                },
            )
            pilot.save(
                folder / "route.geojson",
                {"geometry": {"type": "LineString", "coordinates": [[21, 42, 3000], [21.01, 42, 3100]]}},
            )
            (folder / "route.gpx").write_text("track")
            pilot.save(
                folder / "research-evidence.json",
                {"winter_conditions": {"value": "Ice", "url": "https://example.org"}},
            )
        pilot.run(self.root)
        manifest = pilot.read(pilot.STORE / "_pilot.json")
        self.assertEqual(len(manifest["sample"]), 10)
        slug = next(iter(manifest["sample"]))
        result = pilot.load_result(slug, self.root)
        self.assertEqual(result["fields"]["physical_difficulty"], "easy")
        self.assertNotIn("technical_difficulty", result["fields"])
        self.assertEqual(result["fields"]["winter_conditions"], "Ice")
        self.assertGreaterEqual(len(result["fields"]["description"].split()), 100)
        pilot.save(pilot.STORE / "_accepted.json", {"accepted": True, "pilot_sha256": "stale"})
        with self.assertRaisesRegex(ValueError, "stale"):
            pilot.run(self.root, True)
        with patch("draft_routes.Index", side_effect=AssertionError("recomputed")):
            pilot.run(self.root)
        self.assertEqual(
            pilot.read(self.root / f"trails/{slug}/metadata.json"),
            {"status": "needs_review", "name": "Initial"},
        )
        self.assertEqual(len(result["fields"]["duplicates"].splitlines()), 9)
        with patch("route_overlap.compare", side_effect=AssertionError("recomputed")):
            cached = pilot.regenerate(slug, "duplicates", self.root)
        self.assertEqual(cached, result)
        accepted = hashlib.sha256((pilot.STORE / "_pilot.json").read_bytes()).hexdigest()
        pilot.save(pilot.STORE / "_accepted.json", {"accepted": True, "pilot_sha256": accepted})
        meta = self.root / f"trails/{slug}/metadata.json"
        before = meta.read_bytes()
        pilot.save(meta, {"status": "needs_review", "name": "Changed"})
        with self.assertRaisesRegex(ValueError, "stale"):
            pilot.run(self.root, True)
        meta.write_bytes(before)
        pilot.run(self.root, True)
        self.assertEqual(pilot.read(pilot.STORE / "_batch-report.json")["counts"], 11)
        expanded = pilot.load_result(slug, self.root)
        self.assertEqual(len(expanded["fields"]["duplicates"].splitlines()), 10)
