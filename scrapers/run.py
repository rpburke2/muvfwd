"""Standalone MuvFwd Python collector.

Fetch every configured source, preserve provider identity and failure
information, and write one versioned JSON artifact for the TypeScript pipeline
to consume later. This module performs no relevance filtering, no database
writes, and no publishing decisions.

    python run.py                          collect all sources and write the artifact
    python run.py --dry-run                collect and print, write nothing
    python run.py --only remotive,jobicy   only those boards
    python run.py --only companies         only company boards
    python run.py --scheduled              honor each board's run interval
    python run.py --limit-companies 3      only the first 3 company definitions
    python run.py --output artifact.json   write somewhere else

The default artifact is ``output/collection-artifact.json``.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Sequence

import sources
from artifact import (
    COLLECTOR_NAME,
    COLLECTOR_VERSION,
    DEFAULT_COLLECTION_PATH,
    REQUIRED_JOB_FIELDS,
    SCHEMA_VERSION,
    job_identity,
    utc_now,
    validate_artifact,
    write_json_atomically,
)

COMPANIES_FILE = Path(__file__).with_name("companies.json")
MAX_WORKERS = 12
IDENTITY_JOB_FIELDS = (
    "externalId",
    "source",
    "sourceBoardId",
    "sourceBoardName",
    "title",
    "company",
    "url",
)


@dataclass
class CollectionResult:
    source: str
    source_board_id: str
    source_board_name: str
    source_type: str
    rank: int
    full_coverage: bool
    status: str
    started_at: str
    finished_at: str
    duration_ms: int
    fetched_count: int = 0
    jobs: list[dict] = field(default_factory=list)
    errors: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_artifact(self):
        return {
            "source": self.source,
            "sourceBoardId": self.source_board_id,
            "sourceBoardName": self.source_board_name,
            "sourceType": self.source_type,
            "rank": self.rank,
            "fullCoverage": self.full_coverage,
            "status": self.status,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
            "durationMs": self.duration_ms,
            "fetchedCount": self.fetched_count,
            "jobCount": len(self.jobs),
            "errors": self.errors,
            "warnings": self.warnings,
        }


def _error_payload(error: Any, scope="source") -> dict:
    return {
        "scope": scope,
        "type": type(error).__name__,
        "message": sources.short_error(error),
    }


def _normalize_errors(errors: Iterable[Any], scope="source") -> list[dict]:
    payloads = []
    for error in errors:
        if isinstance(error, dict):
            payloads.append(error)
        elif isinstance(error, str):
            payloads.append({
                "scope": scope,
                "type": "SourceError",
                "message": sources.short_error(error),
            })
        else:
            payloads.append(_error_payload(error, scope))
    return payloads


def _safe_slug(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (value or "").lower()).strip("-")
    return slug or "unknown"


def _started() -> tuple[str, float]:
    return utc_now(), time.perf_counter()


def _finished(started_at: str, started_perf: float) -> tuple[str, str, int]:
    finished_at = utc_now()
    duration_ms = round((time.perf_counter() - started_perf) * 1000)
    return started_at, finished_at, duration_ms


def _validate_source_jobs(
    jobs: list[Any],
    expected_source: str,
    expected_board_id: str,
    expected_board_name: str,
) -> tuple[list[dict], list[str]]:
    """Keep contract-valid jobs and describe every record that was dropped."""
    valid: list[dict] = []
    warnings: list[str] = []

    for index, job in enumerate(jobs):
        if not isinstance(job, dict):
            warnings.append(f"jobs[{index}] was not an object and was skipped.")
            continue

        missing = [field for field in REQUIRED_JOB_FIELDS if field not in job]
        if missing:
            warnings.append(
                f"jobs[{index}] was skipped because it is missing: {', '.join(missing)}."
            )
            continue

        invalid = [
            field for field in IDENTITY_JOB_FIELDS
            if not isinstance(job.get(field), str) or not job[field].strip()
        ]
        if invalid:
            warnings.append(
                f"jobs[{index}] was skipped because these identity fields are "
                f"empty or invalid: {', '.join(invalid)}."
            )
            continue

        if job.get("source") != expected_source:
            warnings.append(
                f"jobs[{index}] reported source {job.get('source')!r} "
                f"instead of {expected_source!r}; skipped."
            )
            continue

        if job.get("sourceBoardId") != expected_board_id:
            warnings.append(
                f"jobs[{index}] reported board {job.get('sourceBoardId')!r} "
                f"instead of {expected_board_id!r}; skipped."
            )
            continue

        if job.get("sourceBoardName") != expected_board_name:
            warnings.append(
                f"jobs[{index}] reported board name {job.get('sourceBoardName')!r} "
                f"instead of {expected_board_name!r}; skipped."
            )
            continue

        valid.append(job)

    return valid, warnings


_JOB_COMPLETENESS_FIELDS = (
    "externalId",
    "title",
    "company",
    "url",
    "applicationUrl",
    "location",
    "description",
    "workplaceType",
    "employmentType",
    "salaryCurrency",
    "department",
    "postedAt",
    "updatedAt",
)


def _job_completeness(job: dict) -> tuple[int, int]:
    """Rank duplicate records by how much usable information they carry."""
    populated = sum(
        1
        for field in _JOB_COMPLETENESS_FIELDS
        if isinstance(job.get(field), str) and job[field].strip()
    )
    populated += sum(
        1
        for field in ("salaryMin", "salaryMax")
        if isinstance(job.get(field), (int, float))
        and not isinstance(job.get(field), bool)
    )
    tags = job.get("tags")
    if isinstance(tags, list):
        populated += sum(
            1 for tag in tags if isinstance(tag, str) and tag.strip()
        )
    description = job.get("description")
    return (populated, len(description) if isinstance(description, str) else 0)


def _deduplicate_jobs(jobs: Iterable[dict]) -> list[dict]:
    """Keep one record per job identity, retaining the most complete one.

    ``artifact.job_identity`` matches the TypeScript validator exactly. The
    first-seen position is preserved and ties keep the earlier record, so the
    result is deterministic.
    """
    kept: list[dict] = []
    positions: dict[str, int] = {}

    for job in jobs:
        identity = job_identity(job)
        if identity is None:
            kept.append(job)
            continue

        position = positions.get(identity)
        if position is None:
            positions[identity] = len(kept)
            kept.append(job)
        elif _job_completeness(job) > _job_completeness(kept[position]):
            kept[position] = job

    return kept


def _deduplicate_results(
    results: Sequence[CollectionResult],
) -> list[CollectionResult]:
    """Collapse repeated job identities across every collection result.

    Identity includes the source board id, so records from different boards can
    never collapse into each other. A duplicate is kept in the result where it
    was first seen and upgraded in place when a later copy is more complete.
    """
    positions: dict[str, tuple[int, int]] = {}
    collected: list[list[dict]] = [[] for _ in results]

    for result_index, result in enumerate(results):
        for job in result.jobs:
            identity = job_identity(job)
            if identity is None:
                collected[result_index].append(job)
                continue

            position = positions.get(identity)
            if position is None:
                positions[identity] = (result_index, len(collected[result_index]))
                collected[result_index].append(job)
                continue

            existing_result, existing_index = position
            existing = collected[existing_result][existing_index]
            if _job_completeness(job) > _job_completeness(existing):
                collected[existing_result][existing_index] = job

    return [
        replace(result, jobs=jobs)
        for result, jobs in zip(results, collected)
    ]


def _result_status(
    status: str,
    jobs: list[dict],
    errors: list[dict],
    warnings: list[str],
) -> str:
    if status == "failed":
        return "failed"
    if not jobs and (errors or warnings):
        return "failed"
    if errors or warnings:
        return "partial"
    if not jobs:
        return "empty"
    return "success"


def collect_board(board: sources.Board) -> CollectionResult:
    """Collect one job board, preserving success, emptiness, partials, and failures."""
    started_at, started_perf = _started()
    jobs: list[Any] = []
    errors: list[dict] = []
    warnings: list[str] = []
    status = "success"

    try:
        jobs = list(board.fn())
    except sources.PartialSourceError as error:
        jobs = list(error.jobs)
        errors = _normalize_errors(error.errors, "feed")
        status = "partial"
    except Exception as error:  # noqa: BLE001 - the artifact records the error
        errors = [_error_payload(error)]
        status = "failed"

    fetched_count = len(jobs)
    valid_jobs, job_warnings = _validate_source_jobs(
        jobs,
        board.key,
        board.source_board_id,
        board.name,
    )
    warnings.extend(job_warnings)
    valid_jobs = _deduplicate_jobs(valid_jobs)

    started_at, finished_at, duration_ms = _finished(started_at, started_perf)
    status = _result_status(status, valid_jobs, errors, warnings)
    full_coverage = board.full_coverage and status in {"success", "empty"}

    if status == "empty":
        warnings.append(
            "Source completed without an error but returned zero usable jobs."
        )

    return CollectionResult(
        source=board.key,
        source_board_id=board.source_board_id,
        source_board_name=board.name,
        source_type=board.source_type,
        rank=board.rank,
        full_coverage=full_coverage,
        status=status,
        started_at=started_at,
        finished_at=finished_at,
        duration_ms=duration_ms,
        fetched_count=fetched_count,
        jobs=valid_jobs,
        errors=errors,
        warnings=warnings,
    )


def collect_company(row: dict) -> CollectionResult:
    """Collect one company definition, preserving an unresolved/failed board."""
    started_at, started_perf = _started()
    name = str(row.get("name") or "").strip() or "Unknown company"
    jobs: list[Any] = []
    errors: list[dict] = []
    warnings: list[str] = []
    status = "success"

    try:
        ats, slug, jobs = sources.fetch_company(row)
        if not isinstance(jobs, list):
            raise TypeError("Company connector returned an invalid response instead of a job list.")
        source = ats
        source_board_id = f"{ats}:{slug}"
        source_board_name = name
        source_type = "company-board"
        rank = 1
        full_coverage = True
    except sources.PartialSourceError as error:
        source = error.source or str(row.get("ats") or "company")
        slug = error.slug or row.get("slug") or _safe_slug(name)
        source_board_id = f"{source}:{slug}"
        source_board_name = name
        source_type = "company-board"
        rank = 1
        full_coverage = False
        jobs = list(error.jobs)
        errors = _normalize_errors(error.errors, "feed")
        status = "partial"
    except Exception as error:  # noqa: BLE001 - the artifact records the error
        configured_ats = str(row.get("ats") or "").strip()
        configured_slug = str(row.get("slug") or "").strip()
        source = configured_ats or "company"
        if configured_ats and configured_slug:
            source_board_id = f"{configured_ats}:{configured_slug}"
        else:
            source_board_id = f"unresolved:{_safe_slug(name)}"
        source_board_name = name
        source_type = "company-board"
        rank = 1
        full_coverage = False
        errors = [_error_payload(error)]
        status = "failed"

    fetched_count = len(jobs)
    valid_jobs, job_warnings = _validate_source_jobs(
        jobs,
        source,
        source_board_id,
        source_board_name,
    )
    warnings.extend(job_warnings)
    valid_jobs = _deduplicate_jobs(valid_jobs)

    started_at, finished_at, duration_ms = _finished(started_at, started_perf)
    status = _result_status(status, valid_jobs, errors, warnings)
    full_coverage = full_coverage and status in {"success", "empty"}

    if status == "empty":
        warnings.append(
            "Company board completed without an error but returned zero usable jobs."
        )

    return CollectionResult(
        source=source,
        source_board_id=source_board_id,
        source_board_name=source_board_name,
        source_type=source_type,
        rank=rank,
        full_coverage=full_coverage,
        status=status,
        started_at=started_at,
        finished_at=finished_at,
        duration_ms=duration_ms,
        fetched_count=fetched_count,
        jobs=valid_jobs,
        errors=errors,
        warnings=warnings,
    )


def _skipped_result(
    *,
    source: str,
    source_board_id: str,
    source_board_name: str,
    source_type: str,
    rank: int,
    full_coverage: bool,
    reason: str,
) -> CollectionResult:
    started_at = utc_now()
    return CollectionResult(
        source=source,
        source_board_id=source_board_id,
        source_board_name=source_board_name,
        source_type=source_type,
        rank=rank,
        full_coverage=full_coverage,
        status="skipped",
        started_at=started_at,
        finished_at=started_at,
        duration_ms=0,
        fetched_count=0,
        jobs=[],
        errors=[{
            "scope": "configuration",
            "type": "MissingConfiguration",
            "message": reason,
        }],
        warnings=[],
    )


def skip_board(board: sources.Board, reason: str) -> CollectionResult:
    return _skipped_result(
        source=board.key,
        source_board_id=board.source_board_id,
        source_board_name=board.name,
        source_type=board.source_type,
        rank=board.rank,
        full_coverage=False,
        reason=reason,
    )


def _unique_duplicate_id(board_id: str, seen: set[str]) -> str:
    candidate = f"duplicate:{board_id}"
    suffix = 2
    while candidate in seen:
        candidate = f"duplicate:{board_id}#{suffix}"
        suffix += 1
    seen.add(candidate)
    return candidate


_STATUS_QUALITY = {
    "skipped": 0,
    "failed": 1,
    "empty": 2,
    "partial": 3,
    "success": 4,
}


def _result_quality(result: CollectionResult) -> tuple[int, int]:
    return (len(result.jobs), _STATUS_QUALITY.get(result.status, 0))


def _isolate_duplicate_boards(
    results: Sequence[CollectionResult],
) -> list[CollectionResult]:
    """Keep the artifact writable when two company definitions resolve to one board.

    The strongest result (most jobs, then best status) is kept in input order and
    every other duplicate is recorded as skipped so its jobs are not double-counted.
    """
    best: dict[str, int] = {}
    for index, result in enumerate(results):
        current = best.get(result.source_board_id)
        if current is None or _result_quality(result) > _result_quality(results[current]):
            best[result.source_board_id] = index

    seen: set[str] = set()
    isolated: list[CollectionResult] = []

    for index, result in enumerate(results):
        if best[result.source_board_id] == index:
            seen.add(result.source_board_id)
            isolated.append(result)
            continue

        isolated.append(replace(
            result,
            source_board_id=_unique_duplicate_id(result.source_board_id, seen),
            full_coverage=False,
            status="skipped",
            fetched_count=0,
            jobs=[],
            errors=[{
                "scope": "configuration",
                "type": "DuplicateBoard",
                "message": (
                    f"Board {result.source_board_id} was already collected; "
                    f"this duplicate result was skipped."
                ),
            }],
            warnings=[],
        ))

    return isolated


def collect_sources(
    boards: Sequence[sources.Board],
    companies: Sequence[dict],
) -> list[CollectionResult]:
    """Collect boards and companies concurrently and preserve input order."""
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futures = [pool.submit(collect_board, board) for board in boards]
        futures += [pool.submit(collect_company, row) for row in companies]
        results = [future.result() for future in futures]
    return _deduplicate_results(_isolate_duplicate_boards(results))


def build_artifact(
    results: Sequence[CollectionResult],
    started_at: str | None = None,
    finished_at: str | None = None,
) -> dict:
    started_at = started_at or utc_now()
    finished_at = finished_at or utc_now()
    results = _deduplicate_results(results)

    artifact = {
        "schemaVersion": SCHEMA_VERSION,
        "artifactType": "collection",
        "collector": {
            "name": COLLECTOR_NAME,
            "version": COLLECTOR_VERSION,
        },
        "generatedAt": finished_at,
        "startedAt": started_at,
        "finishedAt": finished_at,
        "sourceResults": [result.to_artifact() for result in results],
        "jobs": [job for result in results for job in result.jobs],
    }

    errors = validate_artifact(artifact)
    if errors:
        raise ValueError(
            "Collected artifact failed contract validation:\n" + "\n".join(errors)
        )
    return artifact


def load_companies(path: Path = COMPANIES_FILE) -> list[dict]:
    """Load the local company seed file. Known names are de-duplicated."""
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except json.JSONDecodeError as error:
        raise ValueError(f"{path} contains invalid JSON: {error}") from error

    if not isinstance(entries, list):
        raise ValueError(f"{path} must contain a JSON array.")

    seen: set[str] = set()
    companies: list[dict] = []

    for entry in entries:
        if isinstance(entry, str):
            row = {"name": entry}
        elif isinstance(entry, dict):
            row = dict(entry)
        else:
            continue

        name = str(row.get("name") or "").strip()
        if not name:
            continue

        row["name"] = name
        key = (
            f"{row.get('ats')}:{row.get('slug')}"
            if row.get("ats") and row.get("slug")
            else f"unresolved:{_safe_slug(name)}"
        )
        if key in seen:
            continue
        seen.add(key)
        companies.append(row)

    return companies


def select_boards(
    *,
    only: set[str] | None,
    scheduled: bool,
    now: datetime,
) -> tuple[list[sources.Board], list[CollectionResult]]:
    selected: list[sources.Board] = []
    skipped: list[CollectionResult] = []

    for board in sources.BOARDS:
        if only and board.key not in only and board.name.lower() not in only:
            continue

        missing = board.missing_env()
        if missing:
            skipped.append(skip_board(
                board,
                f"Set {', '.join(missing)} to enable {board.name}.",
            ))
            continue

        if scheduled and not board.due(now):
            skipped.append(skip_board(
                board,
                f"{board.name} is not due on the current schedule slot.",
            ))
            continue

        selected.append(board)

    return selected, skipped


def print_summary(results: Sequence[CollectionResult], artifact_path: Path | None) -> None:
    print(f"{'source':<30}{'fetched':>8}{'jobs':>7}  status")
    for result in results:
        print(
            f"{result.source_board_name[:29]:<30}"
            f"{result.fetched_count:>8}{len(result.jobs):>7}  {result.status}"
        )
        for error in result.errors:
            print(f"      {error.get('type', 'Error')}: {error.get('message', '')}")

    counts: dict[str, int] = {}
    for result in results:
        counts[result.status] = counts.get(result.status, 0) + 1

    job_count = sum(len(result.jobs) for result in results)
    summary = ", ".join(
        f"{status}: {counts[status]}"
        for status in sorted(counts)
    ) or "no sources"

    print(f"\n{summary}")
    print(f"Jobs collected: {job_count}")
    if artifact_path is not None:
        print(f"Artifact: {artifact_path}")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--dry-run", action="store_true", help="don't write the artifact")
    parser.add_argument("--scheduled", action="store_true", help="honor each source's schedule")
    parser.add_argument("--only", help="comma list of board keys, plus 'companies'")
    parser.add_argument("--limit-companies", type=int, help="only the first N companies")
    parser.add_argument("--output", type=Path, default=DEFAULT_COLLECTION_PATH)
    parser.add_argument("--sample", type=int, default=0, help="print N collected jobs")
    parser.add_argument(
        "--tolerate-source-failures",
        action="store_true",
        help=(
            "write the artifact and return 0 even when a source failed or was "
            "partial; the TypeScript ingestion pipeline then applies its own "
            "publishing safeguards"
        ),
    )
    args = parser.parse_args(argv)

    only = {x.strip().lower().replace(" ", "") for x in args.only.split(",")} if args.only else None
    now = datetime.now(timezone.utc)
    started_at = utc_now()

    boards, skipped = select_boards(only=only, scheduled=args.scheduled, now=now)

    companies: list[dict] = []
    if not only or "companies" in only:
        companies = load_companies()
        if args.limit_companies is not None:
            companies = companies[:max(0, args.limit_companies)]

    results = skipped + collect_sources(boards, companies)
    finished_at = utc_now()
    artifact = build_artifact(results, started_at, finished_at)

    if args.sample:
        print("\nsample jobs:")
        for job in artifact["jobs"][:args.sample]:
            print(
                f"  [{job['source']}:{job['sourceBoardId']}] {job['title']} "
                f"@ {job['company']} ({job['location'] or 'location not stated'})"
            )

    print_summary(results, None if args.dry_run else args.output)

    if not args.dry_run:
        write_json_atomically(args.output, artifact)
        print(f"Wrote {len(artifact['jobs'])} jobs to {args.output}")

    failed = [result for result in results if result.status == "failed"]
    partial = [result for result in results if result.status == "partial"]
    if (failed or partial) and not args.tolerate_source_failures:
        print(
            f"\n{len(failed)} source(s) failed and {len(partial)} source(s) were partial.",
            file=sys.stderr,
        )
        return 1
    if failed or partial:
        print(
            f"\n{len(failed)} source(s) failed and {len(partial)} source(s) were partial; "
            "the artifact records their statuses.",
            file=sys.stderr,
        )
    if not artifact["jobs"]:
        print("\nNo jobs were collected.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
