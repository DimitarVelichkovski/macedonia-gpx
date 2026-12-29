import importlib.util
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))


@unittest.skipUnless(importlib.util.find_spec("shapely"), "optional research dependencies")
class OverlapTests(unittest.TestCase):
    def test_variants(self):
        from shapely import LineString, MultiLineString
        from route_overlap import classify

        route = LineString([(0, 0), (1000, 0)])
        self.assertEqual(classify(route, route), "exact")
        self.assertEqual(classify(route, route.reverse()), "reversed")
        self.assertIn("near duplicate", classify(route, LineString([(0, 10), (1000, 10)])))
        self.assertIn("partial overlap", classify(route, LineString([(500, 0), (1500, 0)])))
        self.assertIsNone(classify(route, LineString([(500, -500), (500, 500)])))
        self.assertIsNone(classify(route, LineString([(0, 50), (1000, 50)])))
        separate = MultiLineString([[(-200, 0), (-100, 0)], [(1100, 0), (1200, 0)]])
        self.assertIsNone(classify(route, separate))
        self.assertEqual(
            classify(separate, MultiLineString([[(1200, 0), (1100, 0)], [(-100, 0), (-200, 0)]])),
            "reversed",
        )
