from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from source_inventory import inventory


class InventoryTests(unittest.TestCase):
    def test_private_lineage_does_not_infer_permission(self):
        original = {"name": "Initial", "source": "private.gpx"}
        edited = {"name": "Edited", "sources": [{"url": "https://example.org"}],
                  "rights_confirmed": "true", "attribution": "Contributor", "license": "author consent"}
        record = inventory(edited, original)
        self.assertEqual(record["original_name"], "Initial")
        self.assertFalse(record["rights_confirmed"])
        self.assertEqual(record["license"], "author consent")
        self.assertIsNone(record["permission_evidence"])
        self.assertEqual(record["attribution"], "Contributor")
        self.assertEqual(record["sources"], edited["sources"])
