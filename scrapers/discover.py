"""Find more companies to track, using only local collection artifacts.

The collector records Adzuna jobs. This script reads that artifact, finds company
names that keep appearing, guesses which public hiring platform each company
uses, and writes a local candidate artifact for manual review. It never writes
to Supabase and never enables a company automatically.

    python discover.py
    python discover.py --input output/collection-artifact.json
    python discover.py --output output/discovery-candidates.json
    python discover.py --limit 60 --min-jobs 2 --dry-run

The default output is ``output/discovery-candidates.json``.
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

import enrich
import sources
from artifact import (
    COLLECTOR_NAME,
    COLLECTOR_VERSION,
    DEFAULT_COLLECTION_PATH,
    DEFAULT_DISCOVERY_PATH,
    SCHEMA_VERSION,
    validate_artifact,
    write_json_atomically,
)

COMPANIES_FILE = Path(__file__).with_name("companies.json")
MAX_WORKERS = 8


def load_collection(path: Path) -> dict:
    """Read and validate a versioned collection artifact."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise ValueError(f"Collection artifact not found: {path}") from error
    except json.JSONDecodeError as error:
        raise ValueError(f"Collection artifact contains invalid JSON: {path}") from error

    errors = validate_artifact(data)
    if errors:
        raise ValueError(
            f"Collection artifact failed validation: {path}\n" + "\n".join(errors)
        )
    return data


def load_known_names(path: Path = COMPANIES_FILE) -> set[str]:
    if not path.exists():
        return set()
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise ValueError(f"{path} contains invalid JSON: {error}") from error

    names = set()
    for entry in entries if isinstance(entries, list) else []:
        name = entry if isinstance(entry, str) else (entry.get("name") if isinstance(entry, dict) else None)
        if name:
            names.add(enrich.norm_company(str(name)))
    return names


def candidate_names(
    artifact: dict,
    known_names: set[str] | None = None,
    min_jobs: int = 2,
    limit: int = 60,
) -> list[str]:
    """Company names seen repeatedly in Adzuna jobs and not already tracked."""
    known = known_names if known_names is not None else load_known_names()
    counts: Counter[str] = Counter()
    display: dict[str, str] = {}

    for job in artifact.get("jobs", []):
        if job.get("source") != "adzuna":
            continue
        name = str(job.get("company") or "").strip()
        key = enrich.norm_company(name)
        if not key or key in known:
            continue
        counts[key] += 1
        display.setdefault(key, name)

    return [
        display[key]
        for key, count in counts.most_common()
        if count >= min_jobs
    ][:limit]


def _error_payload(error: BaseException) -> dict:
    return {
        "scope": "discovery",
        "type": type(error).__name__,
        "message": sources.short_error(error),
    }


def resolve_candidate(name: str) -> dict:
    """Resolve one company name into a review candidate, preserving errors."""
    try:
        found = sources.resolve_company(name)
    except sources.PartialSourceError as error:
        if error.source and error.slug:
            return {
                "name": name,
                "status": "found",
                "ats": error.source,
                "slug": error.slug,
                "jobCount": len(error.jobs),
                "discoveredVia": "adzuna",
                "reviewRequired": True,
                "error": None,
                "warnings": [
                    sources.short_error(item) for item in error.errors
                ],
            }
        return {
            "name": name,
            "status": "error",
            "ats": None,
            "slug": None,
            "jobCount": 0,
            "discoveredVia": "adzuna",
            "reviewRequired": True,
            "error": _error_payload(error),
            "warnings": [],
        }
    except Exception as error:  # noqa: BLE001 - candidate artifact records the error
        return {
            "name": name,
            "status": "error",
            "ats": None,
            "slug": None,
            "jobCount": 0,
            "discoveredVia": "adzuna",
            "reviewRequired": True,
            "error": _error_payload(error),
            "warnings": [],
        }

    if not found:
        return {
            "name": name,
            "status": "no-board",
            "ats": None,
            "slug": None,
            "jobCount": 0,
            "discoveredVia": "adzuna",
            "reviewRequired": False,
            "error": None,
            "warnings": [],
        }

    ats, slug, jobs = found
    return {
        "name": name,
        "status": "found",
        "ats": ats,
        "slug": slug,
        "jobCount": len(jobs),
        "discoveredVia": "adzuna",
        "reviewRequired": True,
        "error": None,
        "warnings": [],
    }


def resolve_candidates(names: Sequence[str]) -> list[dict]:
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        return list(pool.map(resolve_candidate, names))


def build_discovery_artifact(
    candidates: Sequence[dict],
    collection_path: Path,
) -> dict:
    generated_at = datetime.now(timezone.utc).isoformat()
    return {
        "schemaVersion": SCHEMA_VERSION,
        "artifactType": "discovery-candidates",
        "collector": {
            "name": COLLECTOR_NAME,
            "version": COLLECTOR_VERSION,
        },
        "generatedAt": generated_at,
        "collectionArtifact": str(collection_path),
        "candidateCount": len(candidates),
        "candidates": list(candidates),
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--input", type=Path, default=DEFAULT_COLLECTION_PATH)
    parser.add_argument("--output", type=Path, default=DEFAULT_DISCOVERY_PATH)
    parser.add_argument("--limit", type=int, default=60)
    parser.add_argument("--min-jobs", type=int, default=2)
    parser.add_argument("--dry-run", action="store_true", help="don't write the candidate artifact")
    args = parser.parse_args(argv)

    try:
        artifact = load_collection(args.input)
        known_names = load_known_names()
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1

    names = candidate_names(
        artifact,
        known_names=known_names,
        min_jobs=args.min_jobs,
        limit=args.limit,
    )
    print(f"checking {len(names)} companies from {args.input} ...", flush=True)
    candidates = resolve_candidates(names)

    for candidate in candidates:
        if candidate["status"] == "found":
            print(
                f"  candidate: {candidate['name']} -> "
                f"{candidate['ats']}:{candidate['slug']} "
                f"({candidate['jobCount']} jobs)"
            )
        elif candidate["status"] == "error":
            print(
                f"  error: {candidate['name']}: "
                f"{candidate['error']['message']}"
            )
        else:
            print(f"  no public board: {candidate['name']}")

    review = sum(1 for candidate in candidates if candidate["reviewRequired"])
    print(
        f"{review} candidate(s) to review, "
        f"{len(candidates) - review} with no public board"
    )

    discovery = build_discovery_artifact(candidates, args.input)

    if not args.dry_run:
        write_json_atomically(args.output, discovery)
        print(f"Discovery candidates: {args.output}")
    else:
        print("Dry run: no candidate artifact written.")

    errors = [candidate for candidate in candidates if candidate["status"] == "error"]
    if errors:
        print(
            f"\n{len(errors)} candidate resolution(s) failed.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
