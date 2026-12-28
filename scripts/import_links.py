"""Import selected public GPX links into the local review desk. Never publish them."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from import_trails import import_one, parse_gpx

# Direct files only. A redirect, sign-in or other host requires manual review.
HOSTS = {"npmavrovo.mk", "www.pdtransverzalec.org.mk", "turnimedakinisam.mk",
         "planinarskipateki.mk", "nppelister.mk", "ohridultratrail.com", "vodnomatka.mk",
         "kmt.mk", "www.rostushetrails.com", "moskito.mk"}
MAX_BYTES = 20 * 1024 * 1024
USER_AGENT = "MacedoniaTrails/0.2 (+https://github.com/DimitarVelichkovski/macedonia-gpx)"


class DirectOnly(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def validate(row: dict) -> None:
    for key in ("title", "gpx", "page"):
        if not isinstance(row.get(key), str) or not row[key].strip():
            raise ValueError(f"Missing {key}")
    url = urlsplit(row["gpx"])
    page = urlsplit(row["page"])
    if (url.scheme != "https" or url.netloc not in HOSTS or not url.path.lower().endswith(".gpx")
            or url.query or url.fragment or page.scheme != "https" or "<" in row["title"]
            or ">" in row["title"] or page.username or not page.hostname):
        raise ValueError("Expected a supported direct HTTPS GPX link and source page")


def download(url: str) -> bytes:
    request = Request(url, headers={"User-Agent": USER_AGENT})
    with build_opener(DirectOnly()).open(request, timeout=30) as response:
        data = response.read(MAX_BYTES + 1)
    if not data or len(data) > MAX_BYTES:
        raise ValueError("File is empty or exceeds 20 MiB")
    return data


def import_selected(rows: list, data_dir: Path) -> int:
    if not isinstance(rows, list) or not rows:
        raise ValueError("Select at least one GPX link")
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Expected route objects")
        validate(row)

    cache = data_dir / "cache" / "downloads"
    cache.mkdir(parents=True, exist_ok=True)
    failures = 0
    last_download = None
    for row in rows:
        url = row["gpx"]
        path = cache / (hashlib.sha256(url.encode()).hexdigest() + ".gpx")
        try:
            if not path.exists():
                if last_download is not None:
                    time.sleep(max(0, 1.5 - (time.monotonic() - last_download)))
                last_download = time.monotonic()
                body = download(url)
                part = path.with_suffix(".part")
                try:
                    part.write_bytes(body)
                    parse_gpx(part)
                    part.replace(path)
                finally:
                    part.unlink(missing_ok=True)
            result = import_one(gpx_path=path, output=data_dir / "trails", client=None,
                                source_label=url, rights_confirmed=False,
                                title=row["title"], source_url=row["page"])
            print(f"{result['status']}: {row['title']} -> {result['slug']}")
        except Exception as error:
            failures += 1
            print(f"Failed: {row['title']} ({error})")
    print(f"{len(rows)} selected, {failures} failed. Review locally before publishing.")
    return int(bool(failures))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("queue", type=Path, help="JSON list of {title, page, gpx} records")
    args = parser.parse_args()
    try:
        rows = json.loads(args.queue.read_text(encoding="utf-8-sig"))
        return import_selected(rows, Path(__file__).resolve().parents[1] / "data")
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    raise SystemExit(main())
