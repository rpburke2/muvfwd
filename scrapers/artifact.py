"""Shared contract and file helpers for the standalone Python collector.

The collector produces versioned JSON artifacts. Nothing in this module reads or
writes a database; the artifact is the hand-off boundary to the TypeScript
ingestion pipeline.

Artifact schema version 1:

    {
      "schemaVersion": 1,
      "artifactType": "collection",
      "collector": {"name": "...", "version": "..."},
      "generatedAt": "<ISO-8601 UTC>",
      "startedAt": "<ISO-8601 UTC>",
      "finishedAt": "<ISO-8601 UTC>",
      "sourceResults": [
        {
          "source": "greenhouse",
          "sourceBoardId": "greenhouse:gitlab",
          "sourceBoardName": "GitLab",
          "sourceType": "company-board",
          "rank": 1,
          "fullCoverage": true,
          "status": "success",
          "startedAt": "<ISO-8601 UTC>",
          "finishedAt": "<ISO-8601 UTC>",
          "durationMs": 123,
          "fetchedCount": 42,
          "jobCount": 42,
          "errors": [],
          "warnings": []
        }
      ],
      "jobs": [
        {
          "externalId": "123",
          "source": "greenhouse",
          "sourceBoardId": "greenhouse:gitlab",
          "sourceBoardName": "GitLab",
          "title": "Software Engineer",
          "company": "GitLab",
          "url": "https://boards.greenhouse.io/gitlab/jobs/123",
          "applicationUrl": "https://boards.greenhouse.io/gitlab/jobs/123",
          "location": "Remote",
          "workplaceType": "remote",
          "employmentType": null,
          "description": "...",
          "postedAt": "<ISO-8601 UTC>",
          "updatedAt": null,
          "salaryMin": null,
          "salaryMax": null,
          "salaryCurrency": null,
          "department": null,
          "tags": [],
          "raw": {}
        }
      ]
    }

Source status values:

* ``success``  - the source completed and returned at least one job.
* ``empty``    - the source completed without an error but returned no jobs.
* ``partial``  - the source returned jobs but at least one feed/record failed.
* ``failed``   - the source did not complete and returned no usable jobs.
* ``skipped``  - the source was not attempted (missing configuration/schedule).

An empty result is never reported as ``success``. Job boards and aggregators may
be deliberately sampled; ``fullCoverage`` is reserved for company boards whose
entire board was read.
"""

from __future__ import annotations

import json
import os
import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
COLLECTOR_NAME = "muvfwd-python-collector"
COLLECTOR_VERSION = "1.0.0"

SOURCE_STATUSES = frozenset({
    "success",
    "empty",
    "partial",
    "failed",
    "skipped",
})

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_COLLECTION_PATH = PROJECT_ROOT / "output" / "collection-artifact.json"
DEFAULT_DISCOVERY_PATH = PROJECT_ROOT / "output" / "discovery-candidates.json"

REQUIRED_SOURCE_RESULT_FIELDS = (
    "source",
    "sourceBoardId",
    "sourceBoardName",
    "sourceType",
    "rank",
    "fullCoverage",
    "status",
    "startedAt",
    "finishedAt",
    "durationMs",
    "fetchedCount",
    "jobCount",
    "errors",
    "warnings",
)

REQUIRED_JOB_FIELDS = (
    "externalId",
    "source",
    "sourceBoardId",
    "sourceBoardName",
    "title",
    "company",
    "url",
    "applicationUrl",
    "location",
    "workplaceType",
    "employmentType",
    "description",
    "postedAt",
    "updatedAt",
    "salaryMin",
    "salaryMax",
    "salaryCurrency",
    "department",
    "tags",
    "raw",
)


def utc_now() -> str:
    """Return the current UTC time as an ISO-8601 string."""
    return datetime.now(timezone.utc).isoformat()


def is_iso_timestamp(value: Any) -> bool:
    if not isinstance(value, str) or not value.strip():
        return False
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None


def job_identity(job: dict) -> str | None:
    """Return the identity the TypeScript artifact validator compares, or None.

    The TypeScript validator only de-duplicates jobs whose ``sourceBoardId`` and
    ``externalId`` are non-empty strings, so mirror that exactly and let job-level
    validation report any missing identity separately.
    """
    board_id = job.get("sourceBoardId")
    external_id = job.get("externalId")
    if not isinstance(board_id, str) or not board_id.strip():
        return None
    if not isinstance(external_id, str) or not external_id.strip():
        return None
    return f"{job.get('source')}:{board_id}:{external_id}"


def validate_artifact(payload: Any) -> list[str]:
    """Return human-readable validation errors for a collection artifact."""
    errors: list[str] = []

    if not isinstance(payload, dict):
        return ["Artifact must be a JSON object."]

    if payload.get("schemaVersion") != SCHEMA_VERSION:
        errors.append(
            f"schemaVersion must be {SCHEMA_VERSION!r}, "
            f"found {payload.get('schemaVersion')!r}."
        )
    if payload.get("artifactType") != "collection":
        errors.append(
            f"artifactType must be 'collection', "
            f"found {payload.get('artifactType')!r}."
        )

    collector = payload.get("collector")
    if not isinstance(collector, dict):
        errors.append("collector must be an object.")
    else:
        if not isinstance(collector.get("name"), str) or not collector["name"].strip():
            errors.append("collector.name is required.")
        if not isinstance(collector.get("version"), str) or not collector["version"].strip():
            errors.append("collector.version is required.")

    for field in ("generatedAt", "startedAt", "finishedAt"):
        if not is_iso_timestamp(payload.get(field)):
            errors.append(f"{field} must be an ISO-8601 timestamp.")

    source_results = payload.get("sourceResults")
    if not isinstance(source_results, list):
        errors.append("sourceResults must be a list.")
        source_results = []

    board_ids: set[str] = set()
    board_identity: dict[str, tuple[str, str]] = {}

    for index, result in enumerate(source_results):
        label = f"sourceResults[{index}]"
        if not isinstance(result, dict):
            errors.append(f"{label} must be an object.")
            continue

        for field in REQUIRED_SOURCE_RESULT_FIELDS:
            if field not in result:
                errors.append(f"{label}.{field} is required.")

        if result.get("status") not in SOURCE_STATUSES:
            errors.append(
                f"{label}.status must be one of {sorted(SOURCE_STATUSES)}."
            )

        if not isinstance(result.get("errors"), list):
            errors.append(f"{label}.errors must be a list.")
        if not isinstance(result.get("warnings"), list):
            errors.append(f"{label}.warnings must be a list.")

        if not isinstance(result.get("fetchedCount"), int) or result["fetchedCount"] < 0:
            errors.append(f"{label}.fetchedCount must be a non-negative integer.")
        if not isinstance(result.get("jobCount"), int) or result["jobCount"] < 0:
            errors.append(f"{label}.jobCount must be a non-negative integer.")
        if not isinstance(result.get("rank"), int) or result["rank"] < 1:
            errors.append(f"{label}.rank must be a positive integer.")
        if not isinstance(result.get("fullCoverage"), bool):
            errors.append(f"{label}.fullCoverage must be a boolean.")
        if not isinstance(result.get("source"), str) or not result["source"].strip():
            errors.append(f"{label}.source must be a non-empty string.")
        if not isinstance(result.get("sourceType"), str) or not result["sourceType"].strip():
            errors.append(f"{label}.sourceType must be a non-empty string.")
        if not isinstance(result.get("durationMs"), int) or result["durationMs"] < 0:
            errors.append(f"{label}.durationMs must be a non-negative integer.")
        if result.get("fullCoverage") is True and result.get("status") not in {
            "success",
            "empty",
        }:
            errors.append(
                f"{label}.fullCoverage may only be true for a completed source "
                f"(success or empty)."
            )

        if (
            isinstance(result.get("fetchedCount"), int)
            and isinstance(result.get("jobCount"), int)
            and result["jobCount"] > result["fetchedCount"]
        ):
            errors.append(f"{label}.jobCount cannot exceed fetchedCount.")

        job_count = result.get("jobCount")
        if (
            result.get("status") in {"success", "partial"}
            and isinstance(job_count, int)
            and job_count == 0
        ):
            errors.append(f"{label}.{result.get('status')} requires at least one job.")
        if (
            result.get("status") in {"empty", "failed", "skipped"}
            and isinstance(job_count, int)
            and job_count != 0
        ):
            errors.append(f"{label}.{result.get('status')} must not contain jobs.")

        result_errors = result.get("errors")
        result_warnings = result.get("warnings")
        has_errors = isinstance(result_errors, list) and bool(result_errors)
        has_warnings = isinstance(result_warnings, list) and bool(result_warnings)

        if isinstance(result_errors, list):
            for index, error in enumerate(result_errors):
                if not isinstance(error, dict):
                    errors.append(f"{label}.errors[{index}] must be an object.")
        if isinstance(result_warnings, list):
            for index, warning in enumerate(result_warnings):
                if not isinstance(warning, str) or not warning.strip():
                    errors.append(f"{label}.warnings[{index}] must be a non-empty string.")

        if result.get("status") == "success" and (has_errors or has_warnings):
            errors.append(f"{label}.success must not carry errors or warnings.")
        if result.get("status") == "partial" and not (has_errors or has_warnings):
            errors.append(f"{label}.partial must record at least one error or warning.")
        if result.get("status") == "empty" and has_errors:
            errors.append(f"{label}.empty must not carry errors.")
        if result.get("status") == "failed" and not (has_errors or has_warnings):
            errors.append(f"{label}.failed must record at least one error or warning.")
        if result.get("status") == "skipped" and not has_errors:
            errors.append(f"{label}.skipped must record its reason in errors.")

        for field in ("startedAt", "finishedAt"):
            if not is_iso_timestamp(result.get(field)):
                errors.append(f"{label}.{field} must be an ISO-8601 timestamp.")

        board_id = result.get("sourceBoardId")
        if not isinstance(board_id, str) or not board_id.strip():
            errors.append(f"{label}.sourceBoardId is required.")
        else:
            if board_id in board_ids:
                errors.append(f"{label}.sourceBoardId is duplicated: {board_id}.")
            board_ids.add(board_id)
            board_identity[board_id] = (
                result.get("source"),
                result.get("sourceBoardName"),
            )

    jobs = payload.get("jobs")
    if not isinstance(jobs, list):
        errors.append("jobs must be a list.")
        jobs = []

    seen_job_identities: set[str] = set()

    for index, job in enumerate(jobs):
        label = f"jobs[{index}]"
        if not isinstance(job, dict):
            errors.append(f"{label} must be an object.")
            continue

        for field in REQUIRED_JOB_FIELDS:
            if field not in job:
                errors.append(f"{label}.{field} is required.")

        for field in ("externalId", "source", "sourceBoardId", "sourceBoardName", "title", "company"):
            if field in job and (not isinstance(job[field], str) or not job[field].strip()):
                errors.append(f"{label}.{field} must be a non-empty string.")

        if isinstance(job.get("sourceBoardId"), str) and job["sourceBoardId"] not in board_ids:
            errors.append(
                f"{label}.sourceBoardId has no matching source result: "
                f"{job['sourceBoardId']}."
            )
        else:
            identity = board_identity.get(job.get("sourceBoardId"))
            if identity:
                if job.get("source") != identity[0]:
                    errors.append(
                        f"{label}.source {job.get('source')!r} does not match "
                        f"its sourceResult source {identity[0]!r}."
                    )
                if job.get("sourceBoardName") != identity[1]:
                    errors.append(
                        f"{label}.sourceBoardName {job.get('sourceBoardName')!r} "
                        f"does not match its sourceResult name {identity[1]!r}."
                    )

        for field in ("url", "applicationUrl"):
            if field in job and (
                not isinstance(job[field], str) or not job[field].strip()
            ):
                errors.append(f"{label}.{field} must be a non-empty string.")

        if "description" in job and not isinstance(job["description"], str):
            errors.append(f"{label}.description must be a string.")
        for field in ("postedAt", "updatedAt"):
            if job.get(field) is not None and not is_iso_timestamp(job[field]):
                errors.append(f"{label}.{field} must be an ISO-8601 timestamp or null.")
        for field in (
            "location",
            "workplaceType",
            "employmentType",
            "salaryCurrency",
            "department",
        ):
            if job.get(field) is not None and not isinstance(job[field], str):
                errors.append(f"{label}.{field} must be a string or null.")
        for field in ("salaryMin", "salaryMax"):
            if job.get(field) is not None and not isinstance(job[field], (int, float)):
                errors.append(f"{label}.{field} must be a number or null.")

        if "tags" in job and not isinstance(job["tags"], list):
            errors.append(f"{label}.tags must be a list.")
        if "raw" in job and not isinstance(job["raw"], dict):
            errors.append(f"{label}.raw must be an object.")

        identity = job_identity(job)
        if identity is not None:
            if identity in seen_job_identities:
                errors.append(f"{label} duplicates job identity {identity}.")
            seen_job_identities.add(identity)

    job_counts = Counter(
        job["sourceBoardId"]
        for job in jobs
        if isinstance(job, dict) and isinstance(job.get("sourceBoardId"), str)
    )
    for index, result in enumerate(source_results):
        if not isinstance(result, dict):
            continue
        board_id = result.get("sourceBoardId")
        declared = result.get("jobCount")
        if isinstance(board_id, str) and isinstance(declared, int):
            actual = job_counts.get(board_id, 0)
            if declared != actual:
                errors.append(
                    f"sourceResults[{index}].jobCount is {declared} but "
                    f"{actual} jobs reference {board_id}."
                )

    return errors


def write_json_atomically(path: str | os.PathLike[str], payload: Any) -> Path:
    """Write JSON through a temporary file and atomically replace the target.

    A failed write leaves the previous target untouched, and the temporary file
    is removed so a reader can never mistake a partial file for a complete one.
    """
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)

    fd, temporary = tempfile.mkstemp(
        prefix=f".{target.name}.",
        suffix=".tmp",
        dir=target.parent,
    )

    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())

        os.replace(temporary, target)
        if os.name != "nt":
            try:
                dir_fd = os.open(target.parent, os.O_RDONLY)
                try:
                    os.fsync(dir_fd)
                finally:
                    os.close(dir_fd)
            except OSError:
                pass
    except BaseException:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass
        raise

    return target
