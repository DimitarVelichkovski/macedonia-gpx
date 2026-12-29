"""Exercise the national map without network access or private trails."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "build_catalog.py"


class OverviewTests(unittest.TestCase):
    def test_overview(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data/trails").mkdir(parents=True)

            def build():
                subprocess.run([sys.executable, SCRIPT], cwd=root, check=True)
                return json.loads((root / "public/trails/overview.json").read_text())

            self.assertEqual(build(), [])
            line = [[21, 41, 100]] * 501
            line[77] = [22, 40, 120]
            line[91] = [20, 42, 99]
            line[-1] = [21.5, 41.5, 300]
            for i in range(15):
                folder = root / "data/trails" / str(i)
                folder.mkdir()
                meta = {"slug": str(i), "name": f"Trail {i}",
                        "status": "published" if i < 13 else "needs_review"}
                (folder / "metadata.json").write_text(json.dumps(meta))
                (folder / "generated.json").write_text("{}")
                geometry = {"type": "MultiLineString", "coordinates": [line, [[21, 41], [21, 41 + i/100]]]}
                (folder / "route.geojson").write_text(json.dumps({"geometry": geometry}))

            overview = build()
            self.assertEqual({r["name"] for r in overview}, {f"Trail {i}" for i in range(13)})
            self.assertEqual(len(overview), 13)
            sampled, second = overview[0]["lines"]
            self.assertEqual(len(second), 2)
            self.assertLessEqual(len(sampled), 125)
            self.assertEqual(sampled[0], [41, 21])
            self.assertEqual(sampled[-1], [41.5, 21.5])
            self.assertIn([40, 22], sampled)
            self.assertIn([42, 20], sampled)
