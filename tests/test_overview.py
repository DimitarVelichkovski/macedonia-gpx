"""Exercise the national map without network access or private trails."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "build_catalog.py"
sys.path.insert(0, str(SCRIPT.parent))

from build_catalog import write_catalog
from import_trails import analyze_tracks, create_geojson, parse_gpx
from release import make_manifest


class OverviewTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.trails = self.root / "data/trails"
        self.trails.mkdir(parents=True)
        self.manifest = self.root / "data/manifest.json"
        self.public = self.root / "public/trails"
        self.catalog = self.root / "data/catalog.json"

    def build(self, *, check=True):
        return subprocess.run([sys.executable, SCRIPT, "--published-only"],
                              cwd=self.root, check=check, capture_output=True, text=True)

    def test_empty_catalog(self):
        self.public.mkdir(parents=True)
        write_catalog(self.catalog, self.public, [], [])
        self.assertEqual(json.loads(self.catalog.read_text()), [])
        self.assertEqual(json.loads((self.public / "overview.json").read_text()), [])

    def test_empty_snapshot_rejected(self):
        self.manifest.write_text(json.dumps({"version": "1.0.0", "trails": []}))
        result = self.build(check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Empty snapshot", result.stderr)
        self.assertFalse(self.public.exists())
        self.assertFalse(self.catalog.exists())

    def test_overview(self):
        line = [[21, 41, 100]] * 501
        line[77] = [22, 40, 120]
        line[91] = [20, 42, 99]
        line[-1] = [21.5, 41.5, 300]
        for i in range(15):
            folder = self.trails / str(i)
            folder.mkdir()
            meta = {"slug": str(i), "name": f"Trail {i}",
                    "status": "published" if i < 13 else "needs_review"}
            (folder / "metadata.json").write_text(json.dumps(meta))
            points = "".join(
                f'<trkpt lat="{lat}" lon="{lon}"><ele>{ele}</ele></trkpt>'
                for lon, lat, ele in line
            )
            gpx = folder / "route.gpx"
            gpx.write_text(
                f'<gpx><trk><trkseg>{points}</trkseg><trkseg>'
                f'<trkpt lat="41" lon="21"/><trkpt lat="{41 + i/100}" lon="21"/>'
                '</trkseg></trk></gpx>')
            tracks = parse_gpx(gpx).tracks
            (folder / "generated.json").write_text(json.dumps(analyze_tracks(tracks)))
            feature = create_geojson(tracks, folder.name, meta["name"])
            (folder / "route.geojson").write_text(json.dumps(feature))

        with self.assertRaisesRegex(ValueError, "unpublished route"):
            make_manifest(self.trails, "1.0.0")
        for i in (13, 14):
            (self.trails / str(i)).rename(self.root / str(i))
        self.manifest.write_text(json.dumps(make_manifest(self.trails, "1.0.0")))
        self.build()
        overview = json.loads((self.public / "overview.json").read_text())
        self.assertEqual({r["name"] for r in overview}, {f"Trail {i}" for i in range(13)})
        self.assertEqual(len(overview), 13)
        sampled, second = overview[0]["lines"]
        self.assertEqual(len(second), 2)
        self.assertLessEqual(len(sampled), 125)
        self.assertEqual(sampled[0], [41, 21])
        self.assertEqual(sampled[-1], [41.5, 21.5])
        self.assertIn([40, 22], sampled)
        self.assertIn([42, 20], sampled)
