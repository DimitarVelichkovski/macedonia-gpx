from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from import_trails import estimate_physical_difficulty


class DurationTests(unittest.TestCase):
    def test_boundaries(self):
        for hours, expected in [(1.9, "easy"), (2, "moderate"), (3.9, "moderate"),
                                (4, "hard"), (6, "hard"), (6.1, "very_hard")]:
            with self.subTest(hours=hours):
                self.assertEqual(estimate_physical_difficulty(30, 3000, hours), expected)
                self.assertEqual(estimate_physical_difficulty(1, 0, hours), expected)
