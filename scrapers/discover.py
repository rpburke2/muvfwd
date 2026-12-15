"""Propose employer boards from companies already seen in aggregator feeds.

The collector records every aggregator and company board in a versioned
artifact. This script reads that artifact, finds companies that only appear via
aggregators, resolves their official careers page and ATS board identity using
:mod:`ats_discovery`, and writes an auditable candidate artifact for human
review.

Rules:

* It never writes ``companies.json`` and never activates a board.
* It de-duplicates against the production feed and the local registry, so a
  company that already has a direct board is not proposed again.
* Every candidate carries the evidence used to identify it, including the
  probe attempts and the board's self-reported name.
* ATS identifiers come from a provider response or a link the employer
  published on its own careers page. They are never invented.

    python discover.py
    python discover.py --input output/collection-artifact.json --min-jobs 5
    python discover.py --limit 48 --plan --dry-run

The default output is ``output/discovery-candidates.json``.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

import ats_discovery
import enrich
import sources
from artifact import (
    COLLECTOR_NAME,
    COLLECTOR_VERSION,
    DEFAULT_COLLECTION_PATH,
    DEFAULT_DISCOVERY_PATH,
    SCHEMA_VERSION,
    validate_artifact,
    validate_discovery_artifact,
    write_json_atomically,
)

COMPANIES_FILE = Path(__file__).with_name("companies.json")
FEED_FILE = Path(__file__).resolve().parent.parent / "public" / "jobs.json"

AGGREGATOR_SUFFIX = ":all"
DEFAULT_MIN_JOBS = 5
PRIORITY_MIN_JOBS = 10
DEFAULT_LIMIT = 60
MAX_DOMAIN_HINTS = 3
MAX_SAMPLE_TITLES = 3
MAX_TITLE_EVIDENCE = 200

_URL_RE = re.compile(r"https?://[^\s<>\"')\]]+", re.IGNORECASE)


# ---------- inputs ----------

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


def load_registry(path: Path = COMPANIES_FILE) -> dict:
    """Existing production registry: company names and board identities."""
    names: set[str] = set()
    boards: set[str] = set()

    if not path.exists():
        return {"names": names, "boards": boards}

    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise ValueError(f"{path} contains invalid JSON: {error}") from error

    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or "").strip()
        if name:
            names.add(company_key(name))
        ats = str(entry.get("ats") or "").strip().lower()
        slug = str(entry.get("slug") or "").strip().lower()
        if ats and slug:
            boards.add(f"{ats}:{slug}")
    return {"names": names, "boards": boards}


def load_feed_jobs(path: Path = FEED_FILE) -> list[dict]:
    """Read the published feed, which is the aggregator data users actually see."""
    try:
        jobs = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise ValueError(f"Published feed not found: {path}") from error
    except json.JSONDecodeError as error:
        raise ValueError(f"{path} contains invalid JSON: {error}") from error

    if not isinstance(jobs, list):
        raise ValueError(f"{path} must contain a JSON array of jobs.")
    return [job for job in jobs if isinstance(job, dict)]


def load_feed(path: Path = FEED_FILE) -> dict:
    """Direct boards already live in the published feed.

    A board id that does not end in ``:all`` is an employer board, regardless of
    whether it was collected by Python or by the native TypeScript connectors.
    """
    names: set[str] = set()
    boards: set[str] = set()

    if not path.exists():
        return {"names": names, "boards": boards}

    try:
        jobs = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise ValueError(f"{path} contains invalid JSON: {error}") from error

    for job in jobs if isinstance(jobs, list) else []:
        if not isinstance(job, dict):
            continue
        board_id = str(job.get("sourceBoardId") or "")
        if not board_id or board_id.endswith(AGGREGATOR_SUFFIX):
            continue
        boards.add(board_id.lower())
        name = str(job.get("company") or "").strip()
        if name:
            names.add(company_key(name))
    return {"names": names, "boards": boards}


def company_key(name: str) -> str:
    """Normalized identity used to group and de-duplicate company names."""
    return " ".join(ats_discovery.name_tokens(name))


def is_aggregator_job(job: dict) -> bool:
    board_id = str(job.get("sourceBoardId") or "")
    return board_id.endswith(AGGREGATOR_SUFFIX)


# ---------- evidence ----------

def domain_hints(jobs: Sequence[dict], limit: int = MAX_DOMAIN_HINTS) -> list[str]:
    """Company domains mentioned by aggregator postings, most frequent first."""
    counts: Counter[str] = Counter()

    for job in jobs:
        texts = [job.get("description") or "", job.get("url") or "",
                 job.get("applicationUrl") or ""]
        for text in texts:
            for match in _URL_RE.findall(str(text)):
                host = ats_discovery.registrable_host(match)
                if host:
                    counts[host] += 1

    return [host for host, _ in counts.most_common(limit)]


def aggregator_evidence(jobs: Sequence[dict], known_names: set[str]) -> list[dict]:
    """Group aggregator jobs by company and keep the evidence discovery needs."""
    groups: dict[str, dict] = {}

    for job in jobs:
        if not isinstance(job, dict) or not is_aggregator_job(job):
            continue
        name = str(job.get("company") or "").strip()
        key = company_key(name)
        if not key or key in known_names:
            continue

        group = groups.setdefault(key, {
            "name": name,
            "key": key,
            "jobCount": 0,
            "sources": Counter(),
            "titles": [],
            "allTitles": [],
            "jobs": [],
        })
        group["jobCount"] += 1
        group["sources"][str(job.get("source") or "unknown")] += 1
        title = str(job.get("title") or "").strip()
        if title:
            if len(group["titles"]) < MAX_SAMPLE_TITLES:
                group["titles"].append(title[:160])
            if len(group["allTitles"]) < MAX_TITLE_EVIDENCE:
                group["allTitles"].append(title[:160])
        group["jobs"].append(job)

    companies: list[dict] = []
    for group in groups.values():
        jobs = group.pop("jobs")
        group["sources"] = sorted(group["sources"])
        group["domainHints"] = domain_hints(jobs)
        companies.append(group)

    companies.sort(key=lambda item: (-item["jobCount"], item["key"]))
    return companies


# ---------- cohort selection ----------

def select_cohort(
    companies: Sequence[dict],
    *,
    min_jobs: int = DEFAULT_MIN_JOBS,
    limit: int = DEFAULT_LIMIT,
) -> tuple[list[dict], dict]:
    """Pick the review cohort, highest aggregator activity first."""
    eligible = [company for company in companies if company["jobCount"] >= min_jobs]
    eligible.sort(key=lambda item: (-item["jobCount"], item["key"]))
    selected = eligible[:max(0, limit)]

    stats = {
        "aggregatorOnlyCompanies": len(companies),
        "withAtLeastFive": sum(1 for c in companies if c["jobCount"] >= DEFAULT_MIN_JOBS),
        "withAtLeastTen": sum(1 for c in companies if c["jobCount"] >= PRIORITY_MIN_JOBS),
        "eligible": len(eligible),
        "selected": len(selected),
        "selectedWithAtLeastTen": sum(
            1 for company in selected if company["jobCount"] >= PRIORITY_MIN_JOBS
        ),
    }
    return selected, stats


def priority_for(job_count: int) -> str:
    return "wave-1a" if job_count >= PRIORITY_MIN_JOBS else "wave-1b"


# ---------- discovery ----------

def build_candidates(
    selected: Sequence[dict],
    *,
    known_boards: Sequence[str],
    checked_at: str,
    discover_many=None,
) -> list[dict]:
    """Resolve selected companies without touching the production registry."""
    discover_many = discover_many or ats_discovery.discover_many
    inputs = [
        {
            "name": company["name"],
            "domainHints": company.get("domainHints", []),
            "allTitles": company.get("allTitles", []),
            "checkedAt": checked_at,
        }
        for company in selected
    ]
    resolved = discover_many(inputs, known_boards=known_boards)

    by_key = {company_key(company["name"]): company for company in selected}
    candidates: list[dict] = []

    for record in resolved:
        evidence = by_key.get(company_key(record["name"]), {})
        candidates.append({
            **record,
            "priority": priority_for(evidence.get("jobCount", 0)),
            "aggregatorJobCount": evidence.get("jobCount", 0),
            "aggregatorSources": evidence.get("sources", []),
            "sampleAggregatorTitles": evidence.get("titles", []),
            "domainHints": evidence.get("domainHints", []),
        })

    candidates.sort(key=lambda item: (
        0 if item["priority"] == "wave-1a" else 1,
        -item["aggregatorJobCount"],
        item["name"].lower(),
    ))
    return candidates


def build_discovery_artifact(
    candidates: Sequence[dict],
    evidence_path: Path,
    feed_path: Path | None,
    *,
    evidence_source: str = "published-feed",
    criteria: dict,
    stats: dict,
) -> dict:
    generated_at = datetime.now(timezone.utc).isoformat()
    found = [c for c in candidates if c["status"] == "found"]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "artifactType": "discovery-candidates",
        "collector": {
            "name": COLLECTOR_NAME,
            "version": COLLECTOR_VERSION,
        },
        "generatedAt": generated_at,
        "evidenceSource": evidence_source,
        "collectionArtifact": (
            str(evidence_path) if evidence_source == "collection-artifact" else None
        ),
        "feedArtifact": str(feed_path) if feed_path else None,
        "criteria": criteria,
        "summary": {
            **stats,
            "found": len(found),
            "verified": sum(1 for c in found if c["confidence"] == "verified"),
            "probable": sum(1 for c in found if c["confidence"] == "probable"),
            "noBoard": sum(1 for c in candidates if c["status"] == "no-board"),
            "empty": sum(1 for c in candidates if c["status"] == "empty"),
            "errors": sum(1 for c in candidates if c["status"] == "error"),
        },
        "candidateCount": len(candidates),
        "candidates": list(candidates),
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=None,
        help=(
            "collection artifact to read instead of the published feed; the "
            "feed is the default because it is the aggregator data users see"
        ),
    )
    parser.add_argument("--feed", type=Path, default=FEED_FILE)
    parser.add_argument("--registry", type=Path, default=COMPANIES_FILE)
    parser.add_argument("--output", type=Path, default=DEFAULT_DISCOVERY_PATH)
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT)
    parser.add_argument("--min-jobs", type=int, default=DEFAULT_MIN_JOBS)
    parser.add_argument("--dry-run", action="store_true", help="don't write the candidate artifact")
    parser.add_argument("--plan", action="store_true", help="print the cohort without probing")
    args = parser.parse_args(argv)

    try:
        if args.input is not None:
            artifact = load_collection(args.input)
            evidence_jobs = artifact.get("jobs", [])
            evidence_path = args.input
            evidence_source = "collection-artifact"
        else:
            evidence_jobs = load_feed_jobs(args.feed)
            evidence_path = args.feed
            evidence_source = "published-feed"
        registry = load_registry(args.registry)
        feed = load_feed(args.feed)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1

    known_names = registry["names"] | feed["names"]
    known_boards = sorted(registry["boards"] | feed["boards"])

    companies = aggregator_evidence(evidence_jobs, known_names)
    selected, stats = select_cohort(
        companies, min_jobs=args.min_jobs, limit=args.limit,
    )

    print(
        f"{stats['aggregatorOnlyCompanies']} aggregator-only companies; "
        f"{stats['withAtLeastFive']} with >={args.min_jobs} postings "
        f"({stats['withAtLeastTen']} with >={PRIORITY_MIN_JOBS}); "
        f"reviewing {stats['selected']}."
    )

    if args.plan:
        for company in selected:
            print(
                f"  [{priority_for(company['jobCount'])}] {company['name']} "
                f"({company['jobCount']} postings, "
                f"{', '.join(company['sources'])})"
            )
        return 0

    checked_at = datetime.now(timezone.utc).isoformat()
    candidates = build_candidates(
        selected,
        known_boards=known_boards,
        checked_at=checked_at,
    )

    for candidate in candidates:
        if candidate["status"] == "found":
            print(
                f"  {candidate['name']} -> {candidate['sourceBoardId']} "
                f"({candidate['boardJobCount']} jobs, "
                f"{candidate['confidence']}, {candidate['discoveredVia']})"
            )
        elif candidate["status"] == "error":
            print(f"  error: {candidate['name']}: {candidate['error']['message']}")
        elif candidate["status"] == "empty":
            print(
                f"  empty board: {candidate['name']} -> "
                f"{candidate['sourceBoardId']} (0 jobs; not reviewable yet)"
            )
        else:
            print(f"  no board: {candidate['name']}")

    discovery = build_discovery_artifact(
        candidates,
        evidence_path,
        args.feed,
        evidence_source=evidence_source,
        criteria={
            "evidenceSource": evidence_source,
            "minAggregatorJobs": args.min_jobs,
            "priorityMinJobs": PRIORITY_MIN_JOBS,
            "limit": args.limit,
            "knownBoards": len(known_boards),
        },
        stats=stats,
    )

    errors = validate_discovery_artifact(discovery)
    if errors:
        print(
            "Discovery artifact failed validation:\n" + "\n".join(errors),
            file=sys.stderr,
        )
        return 1

    review = [c for c in candidates if c["status"] == "found"]
    print(
        f"\n{len(review)} candidate board(s) to review "
        f"({discovery['summary']['verified']} verified, "
        f"{discovery['summary']['probable']} probable), "
        f"{discovery['summary']['empty']} empty board(s), "
        f"{discovery['summary']['noBoard']} without a public board, "
        f"{discovery['summary']['errors']} probe error(s)."
    )

    if args.dry_run:
        print("Dry run: no candidate artifact written.")
        return 0

    write_json_atomically(args.output, discovery)
    print(f"Discovery candidates: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
