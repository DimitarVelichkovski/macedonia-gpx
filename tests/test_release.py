"""Offline integration tests. Never edit the tracked snapshot or personal review library."""
import json
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import import_links
from field_review import review_field
from import_trails import analyze_tracks, create_geojson, parse_gpx
from prepare_release import snapshot
from review_gui import slugify as desk_slug
from release import check_snapshot, make_manifest, package, read_json, validate_route


def write(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.review = self.root / "private"
        self.review.mkdir()
        self.public = self.root / "public"
        self.dest = self.public / "trails"
        self.samples = []
        for i in range(3):
            folder = self.root / f"sample-{i}"
            folder.mkdir()
            (folder / "route.gpx").write_text(
                f'<gpx><trk><trkseg><trkpt lat="41" lon="21"><ele>300</ele></trkpt>'
                f'<trkpt lat="41.0{i+1}" lon="21"><ele>330</ele></trkpt></trkseg></trk></gpx>')
            tracks = parse_gpx(folder / "route.gpx").tracks
            write(folder / "generated.json", analyze_tracks(tracks))
            write(folder / "route.geojson", create_geojson(tracks, folder.name, "Hill"))
            write(folder / "metadata.json", dict(
                slug=folder.name, name="Hill", status="published", verified_on="2026-01-01",
                region="North", mountain="Ridge", description="A synthetic walk", water="Dry",
                access="Road", parking="None", markings="Blue", physical_difficulty="easy",
                technical_difficulty="T1", license="own work", source_date="2025-12-12",
                permission_evidence="Recorded by reviewer"))
            self.samples.append(folder)

    def local(self, index=0, **changes):
        source = self.samples[index]
        folder = self.review / source.name
        shutil.copytree(source, folder)
        path = folder / "metadata.json"
        metadata = read_json(path)
        metadata.update(rights_confirmed=True, review_notes="private", source="/private/source.gpx")
        metadata.update(changes)
        write(path, metadata)
        for field in ("physical_difficulty", "technical_difficulty"):
            review_field(folder, {**metadata, "status": "needs_review"}, {}, "verify", field, "Survey")
        return folder

    def publish_locally(self, replace=False):
        return snapshot(self.review, self.dest, "1.2.3", replace)

    def test_missing_library_or_drafts_cannot_erase_snapshot(self):
        original = self.publish_example()
        self.local(1, status="needs_review")
        for replace in (True, False):
            with self.assertRaisesRegex(ValueError, "No approved"):
                self.publish_locally(replace)
            self.assertEqual(check_snapshot(self.public, "1.2.3"), original)

    def publish_example(self):
        folder = self.local()
        original = self.publish_locally()
        shutil.rmtree(folder)
        return original

    def test_merge_preserves_previous_routes_and_strips_private_fields(self):
        self.publish_example()
        new = self.local(1)
        self.local(2, status="archived")
        self.assertEqual(self.publish_locally()["trail_count"], 2)
        public = read_json(self.dest / new.name / "metadata.json")
        self.assertEqual(public["review_notes"], "")
        self.assertNotIn("source", public)
        self.assertEqual(self.publish_locally(replace=True)["trail_count"], 1)

    def test_approval_is_explicit(self):
        original = self.publish_example()
        for value in (False, None, "false", 1):
            folder = self.local(1, rights_confirmed=value)
            with self.assertRaisesRegex(ValueError, "rights"):
                self.publish_locally()
            self.assertEqual(check_snapshot(self.public, "1.2.3"), original)
            shutil.rmtree(folder)

    def test_stale_grades_block_export(self):
        folder = self.local()
        (folder / "route.gpx").write_bytes((folder / "route.gpx").read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "verify snow-free"):
            self.publish_locally()

    def test_unsupported_permissions_cannot_export(self):
        for changes in (dict(license="private only"), dict(permission_evidence="https://example.org"),
                        dict(license="CC BY 4.0", attribution="Missing public credit")):
            folder = self.local(**changes)
            with self.assertRaisesRegex(ValueError, "missing"):
                self.publish_locally()
            self.assertFalse(self.dest.exists())
            shutil.rmtree(folder)

    def test_slug_and_partial_snapshot(self):
        folder = self.local(slug="../private")
        with self.assertRaisesRegex(ValueError, "slug"):
            self.publish_locally()
        shutil.rmtree(folder)
        (self.local() / "generated.json").unlink()
        with self.assertRaisesRegex(ValueError, "generated.json"):
            self.publish_locally()

    def test_modified_gpx_and_wrong_version_are_rejected(self):
        self.publish_example()
        with self.assertRaisesRegex(ValueError, "manifest"):
            check_snapshot(self.public, "3.0.0")
        gpx = next(self.dest.glob("*/route.gpx"))
        gpx.write_bytes(gpx.read_bytes() + b"\n")
        with self.assertRaisesRegex(ValueError, "manifest"):
            check_snapshot(self.public, "1.2.3")

    def test_private_names_block_snapshot_and_leave_existing_public_files_intact(self):
        original = self.publish_example()
        for target in ("slug", "source", "url", "geojson", "gpx"):
            with self.subTest(target=target):
                folder = self.local(1, name="Approved public title")
                name = "Confidential & Old"
                if target == "slug":
                    name = folder.name.replace("-", " ")
                if target in {"source", "url"}:
                    meta = read_json(folder / "metadata.json")
                    meta["sources"] = [{"label": name if target == "source" else "Reference",
                                        "url": "https://example.org/Confidential+%26+Old" if target == "url"
                                        else "https://example.org/"}]
                    write(folder / "metadata.json", meta)
                if target == "geojson":
                    geo = read_json(folder / "route.geojson")
                    geo["properties"]["name"] = name
                    write(folder / "route.geojson", geo)
                if target == "gpx":
                    path = folder / "route.gpx"
                    content = path.read_text(encoding="utf-8-sig")
                    path.write_text(content.replace("</gpx>", "<name>Confidential &amp; Old</name></gpx>"))
                write(folder / "original-draft.json", {"name": name})
                with self.assertRaisesRegex(ValueError, "Private original name"):
                    self.publish_locally()
                self.assertEqual(check_snapshot(self.public, "1.2.3"), original)
                shutil.rmtree(folder)

    def test_imported_cyrillic_name_blocks_derived_private_slug(self):
        original = "Приватна патека"
        slug = desk_slug(original)
        folder = self.local(name="Approved public title", slug=slug)
        generated = read_json(folder / "generated.json")
        generated["suggested_name"] = original
        write(folder / "generated.json", generated)
        folder.rename(self.review / slug)
        with self.assertRaisesRegex(ValueError, "Private original name"):
            self.publish_locally()
        self.assertFalse(self.dest.exists())

    def test_mismatched_coordinates_leave_previous_release_intact(self):
        original = self.publish_example()
        path = self.local(1) / "route.geojson"
        feature = read_json(path)
        coords = feature["geometry"]["coordinates"]
        if feature["geometry"]["type"] == "MultiLineString":
            coords = coords[0]
        coords[0][0] += 0.1
        write(path, feature)
        with self.assertRaisesRegex(ValueError, "coordinates"):
            self.publish_locally()
        self.assertEqual(check_snapshot(self.public, "1.2.3"), original)

    def test_duplicate_files_and_extra_files_are_rejected(self):
        self.publish_example()
        folder = next(self.dest.iterdir())
        duplicate = self.dest / "another"
        shutil.copytree(folder, duplicate)
        path = duplicate / "metadata.json"
        write(path, {**read_json(path), "slug": duplicate.name})
        with self.assertRaisesRegex(ValueError, "duplicate GPX"):
            make_manifest(self.dest, "1.2.3")
        (folder / "secret.txt").touch()
        with self.assertRaisesRegex(ValueError, "expected only"):
            validate_route(folder)

    def test_repeatable_public_archive(self):
        manifest = self.publish_example()
        one = package(self.public, manifest, self.root / "dist").read_bytes()
        two = package(self.public, manifest, self.root / "dist")
        self.assertEqual(one, two.read_bytes())
        slug = self.samples[0].name
        with ZipFile(two) as archive:
            self.assertEqual(set(archive.namelist()),
                             {"manifest.json", f"trails/{slug}.gpx", f"trails/{slug}.geojson"})
            self.assertIsNone(archive.testzip())

    def test_selected_links_import_as_drafts_and_reuse_cache(self):
        row = {"title": "Sample", "page": "https://npmavrovo.mk/gpx", "gpx": "https://npmavrovo.mk/test.gpx"}
        with patch.object(import_links, "download", return_value=(self.samples[0] / "route.gpx").read_bytes()) as fetch:
            self.assertEqual(import_links.import_selected([row, row], self.root), 0)
            fetch.assert_called_once()
        meta = read_json(self.root / "trails/sample/metadata.json")
        self.assertIs(meta["rights_confirmed"], False)
        self.assertEqual(meta["status"], "needs_review")
        self.assertEqual(meta["sources"][0]["url"], row["page"])

    def test_bad_download_is_reported_without_importing(self):
        row = {"title": "Bad", "page": "https://npmavrovo.mk/gpx", "gpx": "https://npmavrovo.mk/test.gpx"}
        with patch.object(import_links, "download", return_value=b"<html>Oops</html>"):
            self.assertEqual(import_links.import_selected([row], self.root), 1)
        self.assertFalse((self.root / "trails").exists())
        self.assertEqual(list(self.root.rglob("*.part")), [])
        for path in ("http://localhost/a.gpx", "https://npmavrovo.mk.evil.test/a.gpx", "https://npmavrovo.mk/index"):
            with self.assertRaises(ValueError):
                import_links.validate({**row, "gpx": path})


if __name__ == "__main__":
    unittest.main()
