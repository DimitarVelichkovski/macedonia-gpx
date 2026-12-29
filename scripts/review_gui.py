#!/usr/bin/env python3
"""Local-only browser GUI for reviewing and approving trail metadata."""
from __future__ import annotations

import argparse
import base64
import secrets
from functools import wraps
import hashlib
import json
import mimetypes
import subprocess
import sys
import threading
import webbrowser
import re
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

from field_review import FIELDS, digest, review_field, reviews, route_digest, save_reviews
from trail_pilot import STORE, load_result, regenerate

ROOT = Path(__file__).resolve().parents[1]
TRAILS = ROOT / "data" / "trails"
UI = ROOT / "review"
WRITE_LOCK = threading.Lock()


def authenticated(handler):
    @wraps(handler)
    def checked(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get("Host") != host:
            return self.send_error(403)
        if self.command != "GET" and self.headers.get("Origin") != "http://" + host:
            return self.send_error(403)
        if self.command == "GET" and urlparse(self.path).path in {
            "/", "/index.html", "/review.css", "/review.js", "/vendor/leaflet.css", "/vendor/leaflet.js"
        }:
            return handler(self)
        auth = self.headers.get("Authorization", "").encode("latin1")
        if not secrets.compare_digest(auth, self.server.authorization):
            return self.send_json({"error": "Sign in with the current terminal password."}, 401)
        if self.command == "GET":
            return handler(self)
        with WRITE_LOCK:
            return handler(self)
    return checked


EDITABLE_FIELDS = {
    *FIELDS, "review_notes", "sources", "rights_confirmed", "attribution",
    "permission_evidence", "source_date", "source_url", "license",
}
AUTO_SOURCE_PREFIXES = (
    "openstreetmap route start", "opentopomap route start",
    "openstreetmap reverse-geocoded feature", "wikipedia:",
    "manual web research search",
)


def trail_folder(slug: str) -> Path | None:
    if not slug or any(character not in "abcdefghijklmnopqrstuvwxyz0123456789-" for character in slug):
        return None
    folder = TRAILS / slug
    if folder.resolve() != folder or any((folder / name).is_symlink() for name in (
        "metadata.json", "generated.json", "route.gpx", "route.geojson", "field-review.json",
        "metadata.json.tmp", "field-review.tmp", "research-evidence.json", "original-draft.json",
    )):
        return None
    return folder if (folder / "metadata.json").is_file() and (folder / "generated.json").is_file() else None


def slugify(value: str) -> str:
    readable = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return readable or f"trail-{hashlib.sha1(value.encode('utf-8')).hexdigest()[:8]}"


def load_trail(slug: str) -> tuple[Path, dict, dict]:
    folder = trail_folder(slug)
    if folder is None:
        raise KeyError(slug)
    metadata = json.loads((folder / "metadata.json").read_text(encoding="utf-8-sig"))
    if metadata.get("slug") != slug:
        raise KeyError(slug)
    generated = json.loads((folder / "generated.json").read_text(encoding="utf-8-sig"))
    return folder, metadata, generated


def visible_sources(sources: list[dict]) -> list[dict]:
    return [
        {"label": str(source.get("label", "")).strip(), "url": str(source.get("url", "")).strip()}
        for source in sources
        if source.get("label") and source.get("url")
        and not str(source["label"]).strip().lower().startswith(AUTO_SOURCE_PREFIXES)
    ]


def missing_fields(metadata: dict) -> list[str]:
    missing = []
    for field in ("name", "region", "mountain", "description", "water", "access", "parking", "markings"):
        if not str(metadata.get(field, "")).strip():
            missing.append(field.replace("_", " "))
    if metadata.get("physical_difficulty") in {None, "", "unknown"}:
        missing.append("physical difficulty")
    if metadata.get("technical_difficulty") in {None, "", "unknown"}:
        missing.append("technical difficulty")
    if metadata.get("rights_confirmed") is not True:
        missing.append("publication rights")
    return missing


def trail_payload(slug: str) -> dict:
    folder, metadata, generated = load_trail(slug)
    pilot = load_result(slug, TRAILS.parent) or {}
    records = reviews(folder, metadata)
    public_metadata = dict(metadata)
    public_metadata["sources"] = visible_sources(metadata.get("sources") or [])
    return {
        "revision": digest([metadata, records, pilot, route_digest(folder)]),
        "pilot": pilot,
        "fields": FIELDS,
        "verified": records,
        "metadata": public_metadata,
        "generated": generated,
        "missing": missing_fields(metadata),
    }


def list_payload() -> list[dict]:
    trails = []
    manifest = STORE / "_pilot.json"
    pilot = json.loads(manifest.read_text(encoding="utf-8")) if manifest.is_file() else {}
    sample = pilot.get("sample", {}) if pilot.get("root") == str(TRAILS.parent) else {}
    for folder in TRAILS.iterdir():
        if not trail_folder(folder.name):
            continue
        try:
            _, metadata, generated = load_trail(folder.name)
        except KeyError:
            continue
        trails.append({
            "slug": metadata["slug"],
            "pilot": folder.name in sample,
            "name": metadata.get("name", metadata["slug"]),
            "status": metadata.get("status", "needs_review"),
            "region": metadata.get("region", ""),
            "mountain": metadata.get("mountain", ""),
            "distance_km": generated.get("distance_km", 0),
            "missing": missing_fields(metadata),
        })
    order = {"needs_review": 0, "published": 1, "archived": 2}
    return sorted(trails, key=lambda trail: (order.get(trail["status"], 1), trail["name"].casefold()))


def save_metadata(folder: Path, metadata: dict) -> None:
    if (folder / "field-review.json").exists():
        save_reviews(folder, reviews(folder, metadata))
    pending = folder / "metadata.json.tmp"
    pending.write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    pending.replace(folder / "metadata.json")


class ReviewHandler(BaseHTTPRequestHandler):
    server_version = "MacedoniaTrailReview/1.0"

    def end_headers(self):
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:
        # Request paths can contain unpublished names.
        pass

    def send_json(self, payload: object, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_path(self, path: Path, content_type: str | None = None) -> None:
        if not path.exists() or not path.is_file():
            self.send_error(404)
            return
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 2 * 1024 * 1024:
            raise ValueError("Expected a nonempty request up to 2 MiB.")
        data = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Expected a JSON object.")
        return data

    @authenticated
    def do_GET(self) -> None:
        path = unquote(urlparse(self.path).path)
        if path in {"/", "/index.html"}:
            self.send_path(UI / "index.html", "text/html; charset=utf-8")
        elif path == "/review.css":
            self.send_path(UI / "review.css", "text/css; charset=utf-8")
        elif path == "/review.js":
            self.send_path(UI / "review.js", "text/javascript; charset=utf-8")
        elif path == "/vendor/leaflet.css":
            self.send_path(ROOT / "node_modules" / "leaflet" / "dist" / "leaflet.css", "text/css; charset=utf-8")
        elif path == "/vendor/leaflet.js":
            self.send_path(ROOT / "node_modules" / "leaflet" / "dist" / "leaflet.js", "text/javascript; charset=utf-8")
        elif path == "/api/trails":
            self.send_json({"trails": list_payload()})
        elif path.startswith("/api/trails/"):
            slug = path.removeprefix("/api/trails/")
            try:
                self.send_json(trail_payload(slug))
            except KeyError:
                self.send_json({"error": "Trail not found"}, 404)
        elif path.startswith("/routes/") and path.endswith(".gpx"):
            slug = path.removeprefix("/routes/").removesuffix(".gpx")
            folder = trail_folder(slug)
            if folder is None:
                self.send_error(404)
            else:
                self.send_path(folder / "route.gpx", "text/plain; charset=utf-8")
        elif path.startswith("/routes/") and path.endswith(".geojson"):
            slug = path.removeprefix("/routes/").removesuffix(".geojson")
            folder = trail_folder(slug)
            if folder is None:
                self.send_error(404)
            else:
                self.send_path(folder / "route.geojson", "application/geo+json; charset=utf-8")
        else:
            self.send_error(404)

    @authenticated
    def do_PUT(self) -> None:
        path = unquote(urlparse(self.path).path)
        if not path.startswith("/api/trails/"):
            self.send_error(404)
            return
        slug = path.removeprefix("/api/trails/")
        try:
            folder, metadata, _ = load_trail(slug)
            values = self.read_json()
            if values.get("revision") != trail_payload(slug)["revision"]:
                return self.send_json({"error": "Trail changed. Reload before saving."}, 409)
            if metadata["status"] == "archived":
                return self.send_json({"error": "Restore this trail before editing."}, 409)
            for field in EDITABLE_FIELDS.intersection(values):
                value = values[field]
                if field in {"hazards", "recommended_seasons"}:
                    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
                        raise ValueError("Invalid list field.")
                elif field == "sources":
                    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
                        raise ValueError("Invalid sources.")
                elif field != "rights_confirmed" and not isinstance(value, str):
                    raise ValueError("Expected text.")
            if "rights_confirmed" in values and not isinstance(values["rights_confirmed"], bool):
                raise ValueError("Invalid rights confirmation.")
            # Keep discovery links and original citations hidden by the public source editor.
            originals = metadata.get("sources") or []
            if "sources" in values:
                visible = visible_sources(values["sources"])
                values["sources"] = [src for src in originals if not visible_sources([src])] + visible
            changes = {field: values[field] for field in EDITABLE_FIELDS.intersection(values)
                       if metadata.get(field) != values[field]}
            if not changes:
                return self.send_json({"ok": True, **trail_payload(slug)})
            if "name" in changes and not (folder / "original-draft.json").exists():
                # The pilot already reads this private sidecar. Preserve first source attribution.
                with (folder / "original-draft.json").open("x", encoding="utf-8") as backup:
                    json.dump(metadata, backup, ensure_ascii=False, indent=2)
            metadata.update(changes)
            if metadata.get("status") in {"verified", "published"}:
                metadata["status"] = "needs_review"
                metadata["verified_on"] = None
            save_metadata(folder, metadata)
            self.send_json({"ok": True, **trail_payload(slug)})
        except KeyError:
            self.send_json({"error": "Trail not found"}, 404)
        except ValueError as error:
            self.send_json({"error": str(error)}, 400)

    @authenticated
    def do_POST(self) -> None:
        path = unquote(urlparse(self.path).path)
        if path == "/api/trails/import":
            self.import_trail()
            return
        if not path.startswith("/api/trails/"):
            self.send_error(404)
            return
        action = path.rsplit("/", 1)[-1]
        if action not in {"approve", "archive", "restore", "verify", "unverify", "regenerate"}:
            self.send_error(404)
            return
        slug = path.removeprefix("/api/trails/").removesuffix(f"/{action}")
        try:
            folder, metadata, _ = load_trail(slug)
            data = self.read_json()
            detail = trail_payload(slug)
            if data.get("revision") != detail["revision"]:
                return self.send_json({"error": "Trail changed. Reload before continuing."}, 409)
            field = data.get("field")
            if action in {"verify", "unverify"}:
                review_field(folder, metadata, detail["pilot"], action, field, data.get("evidence"))
                return self.send_json(trail_payload(slug))
            if action == "regenerate":
                if field not in FIELDS or not detail["pilot"] or metadata["status"] != "needs_review":
                    raise ValueError("Regeneration requires a selected pilot draft.")
                try:
                    regenerate(slug, field, TRAILS.parent)
                except (ImportError, OSError, RuntimeError, ValueError, KeyError):
                    return self.send_json({"error": "Check pilot selection, cached geography and Shapely 2."}, 422)
                return self.send_json(trail_payload(slug))
            if action == "approve":
                if metadata["status"] != "needs_review":
                    self.send_json({"error": "Trail changed. Reload before approving."}, 409)
                    return
                missing = missing_fields(metadata)
                if missing:
                    self.send_json({"error": "Complete the approval checklist first.", "missing": missing}, 422)
                    return
                metadata["status"] = "published"
                metadata["verified_on"] = date.today().isoformat()
            elif action == "archive":
                metadata["status"] = "archived"
                metadata["verified_on"] = None
            else:
                metadata["status"] = "needs_review"
                metadata["verified_on"] = None
            save_metadata(folder, metadata)
            self.send_json({"ok": True, **trail_payload(slug)})
        except KeyError:
            self.send_json({"error": "Trail not found"}, 404)
        except ValueError as error:
            self.send_json({"error": str(error)}, 422)

    def import_trail(self) -> None:
        name = unquote(self.headers.get("X-Trail-Name", "")).strip()
        original_name = unquote(self.headers.get("X-Filename", "route.gpx")).strip()
        length = int(self.headers.get("Content-Length", "0"))
        if not name:
            self.send_json({"error": "Enter a public trail name."}, 400)
            return
        if length <= 0 or length > 50 * 1024 * 1024:
            self.send_json({"error": "Choose a GPX file smaller than 50 MB."}, 400)
            return
        slug = slugify(name)
        if not slug:
            self.send_json({"error": "The trail name cannot produce a valid URL slug."}, 400)
            return
        if trail_folder(slug) is not None:
            self.send_json({"error": f"A trail named '{name}' already exists. Choose a more specific name."}, 409)
            return

        incoming = TRAILS.parent / "incoming"
        incoming.mkdir(parents=True, exist_ok=True)
        safe_stem = slugify(Path(original_name).stem) or slug
        incoming_path = incoming / f"{safe_stem}.gpx"
        suffix = 2
        while incoming_path.exists():
            incoming_path = incoming / f"{safe_stem}-{suffix}.gpx"
            suffix += 1
        incoming_path.write_bytes(self.rfile.read(length))
        try:
            subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "import_gpx.py"), str(incoming_path), "--name", name,
                 "--output", str(TRAILS)],
                cwd=ROOT,
                check=True,
                capture_output=True,
                text=True,
            )
            self.send_json({"ok": True, "slug": slug, "trail": trail_payload(slug), "trails": list_payload()}, 201)
        except subprocess.CalledProcessError as error:
            incoming_path.unlink(missing_ok=True)
            self.send_json({"error": error.stderr.strip() or error.stdout.strip() or "GPX import failed"}, 400)


def main() -> int:
    global TRAILS
    parser = argparse.ArgumentParser(description="Start the local trail review GUI.")
    parser.add_argument("--host", choices=["127.0.0.1"], default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--data", type=Path, help="Private data directory shared with the offline pilot")
    args = parser.parse_args()
    if args.data:
        data = args.data.resolve()
        if data.name != "data" or not (data / "trails").is_dir() or (data / "trails").is_symlink():
            parser.error("Choose an existing private data directory containing trails.")
        TRAILS = data / "trails"
    TRAILS.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((args.host, args.port), ReviewHandler)
    password = secrets.token_urlsafe(24)
    server.authorization = b"Basic " + base64.b64encode(f"admin:{password}".encode())
    print(f"Username: admin   Temporary password: {password}", flush=True)
    url = f"http://{args.host}:{server.server_port}/"
    print(f"Macedonia Trails review desk: {url}")
    print("Press Ctrl+C to stop it.")
    if not args.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nReview desk stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
