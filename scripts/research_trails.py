#!/usr/bin/env python3
"""Create evidence-backed AI research drafts. Never publishes or overwrites metadata."""
from __future__ import annotations

import argparse
import json
import os
import urllib.error
import urllib.request
from pathlib import Path


SYSTEM = """Research a hiking route in North Macedonia. Use web search. Return evidence-backed information for a human reviewer. Be conservative: never claim water is drinkable, a trail is marked, or access is open without a source. Sources must be relevant web pages, not search-result pages. This is a draft for human review, not publication."""

RESEARCH_SCHEMA = {
    "type": "object",
    "properties": {
        "description": {"type": "string"},
        "region": {"type": "string"},
        "mountain": {"type": "string"},
        "technical_difficulty": {"type": "string"},
        "water": {"type": "string"},
        "access": {"type": "string"},
        "parking": {"type": "string"},
        "markings": {"type": "string"},
        "hazards": {"type": "array", "items": {"type": "string"}},
        "recommended_seasons": {"type": "array", "items": {"type": "string"}},
        "sources": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string"},
                    "url": {"type": "string"},
                },
                "required": ["label", "url"],
                "additionalProperties": False,
            },
        },
        "confidence_notes": {"type": "string"},
    },
    "required": [
        "description",
        "region",
        "mountain",
        "technical_difficulty",
        "water",
        "access",
        "parking",
        "markings",
        "hazards",
        "recommended_seasons",
        "sources",
        "confidence_notes",
    ],
    "additionalProperties": False,
}


def api_error_message(error: urllib.error.HTTPError) -> str:
    """Extract the useful OpenAI error without exposing request headers or the API key."""
    raw = error.read().decode("utf-8", errors="replace")
    try:
        details = json.loads(raw).get("error", {})
    except json.JSONDecodeError:
        details = {}

    message = details.get("message") or raw or error.reason
    extras = [
        f"param={details['param']}" if details.get("param") else "",
        f"code={details['code']}" if details.get("code") else "",
    ]
    suffix = ", ".join(value for value in extras if value)
    return f"OpenAI API returned HTTP {error.code}: {message}" + (f" ({suffix})" if suffix else "")


def response_text(result: dict) -> str:
    """Read assistant text from a raw Responses API result."""
    parts = []
    for item in result.get("output", []):
        if item.get("type") != "message":
            continue
        for part in item.get("content", []):
            if part.get("type") == "refusal":
                raise RuntimeError(f"The model refused this request: {part.get('refusal', 'unknown reason')}")
            if part.get("type") == "output_text":
                parts.append(part.get("text", ""))
    if not parts:
        raise RuntimeError("OpenAI returned no output text.")
    return "".join(parts)


def research(folder: Path, model: str) -> None:
    metadata = json.loads((folder / "metadata.json").read_text(encoding="utf-8-sig"))
    generated = json.loads((folder / "generated.json").read_text(encoding="utf-8-sig"))
    prompt = (
        f"Trail: {metadata.get('name')}\n"
        f"Region hint: {metadata.get('region')}\n"
        f"Mountain hint: {metadata.get('mountain')}\n"
        f"GPX facts: distance {generated.get('distance_km')} km, "
        f"ascent {generated.get('ascent_m')} m, start {generated.get('start')}, "
        f"midpoint {generated.get('midpoint')}."
    )
    body = {
        "model": model,
        "instructions": SYSTEM,
        "input": prompt,
        "tools": [{"type": "web_search"}],
        "text": {
            "format": {
                "type": "json_schema",
                "name": "trail_research",
                "strict": True,
                "schema": RESEARCH_SCHEMA,
            }
        },
    }
    request = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            result = json.loads(response.read())
    except urllib.error.HTTPError as error:
        raise RuntimeError(api_error_message(error)) from None
    except urllib.error.URLError as error:
        raise RuntimeError(f"Could not reach the OpenAI API: {error.reason}") from None

    draft = json.loads(response_text(result))
    draft["model"] = model
    draft["response_id"] = result.get("id")
    (folder / "research-draft.json").write_text(
        json.dumps(draft, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("slug", nargs="*")
    parser.add_argument("--trails", type=Path, default=Path("data/trails"))
    parser.add_argument("--model", default="gpt-5.6-luna")
    parser.add_argument("--limit", type=int, default=5)
    args = parser.parse_args()

    if not os.environ.get("OPENAI_API_KEY"):
        raise SystemExit("Set OPENAI_API_KEY before running AI research.")

    folders = (
        [args.trails / slug for slug in args.slug]
        if args.slug
        else [
            path
            for path in sorted(args.trails.iterdir())
            if path.is_dir()
            and (path / "metadata.json").exists()
            and not (path / "research-draft.json").exists()
        ]
    )
    for folder in folders[: args.limit]:
        print(f"Researching {folder.name}...")
        research(folder, args.model)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
