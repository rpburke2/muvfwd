"""Source compliance enforcement for the standalone collector.

The collector and the TypeScript pipeline share one written registry:
``config/source-compliance.json``. A source may only be fetched when the
registry marks it ``approved``. A missing entry is unreviewed and is denied,
so a new connector cannot collect merely because it works.

This module has no network access and no side effects beyond a cached read of
the registry file.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

REGISTRY_PATH = (
    Path(__file__).resolve().parent.parent / "config" / "source-compliance.json"
)
STATUSES = ("approved", "prohibited", "unresolved")


class ComplianceRegistryError(ValueError):
    """The compliance registry is missing or malformed, so nothing is approved."""


def load_registry(path: Path | None = None) -> dict[str, dict[str, Any]]:
    """Load and validate the registry; raise rather than partially trust it."""
    target = Path(path) if path is not None else REGISTRY_PATH

    try:
        payload = json.loads(target.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise ComplianceRegistryError(
            f"Source compliance registry is missing: {target}"
        ) from error
    except json.JSONDecodeError as error:
        raise ComplianceRegistryError(
            f"Source compliance registry contains invalid JSON: {target}"
        ) from error

    if not isinstance(payload, dict):
        raise ComplianceRegistryError(
            "Source compliance registry must be a JSON object."
        )

    sources = payload.get("sources")
    if not isinstance(sources, dict) or not sources:
        raise ComplianceRegistryError(
            "Source compliance registry must contain a non-empty sources object."
        )

    registry: dict[str, dict[str, Any]] = {}

    for source, record in sources.items():
        if (
            not isinstance(source, str)
            or not source
            or source != source.strip().lower()
        ):
            raise ComplianceRegistryError(
                f"Source compliance registry has an invalid source key: {source!r}."
            )
        if not isinstance(record, dict):
            raise ComplianceRegistryError(
                f"Source compliance registry entry {source!r} must be an object."
            )
        if record.get("status") not in STATUSES:
            raise ComplianceRegistryError(
                f"Source compliance registry entry {source!r} has an invalid "
                f"status: {record.get('status')!r}."
            )
        for field in (
            "displayName",
            "decision",
            "thirdPartyCollection",
            "republication",
            "termsUrl",
            "evidence",
            "applicationLinkPolicy",
        ):
            value = record.get(field)
            if not isinstance(value, str) or not value.strip():
                raise ComplianceRegistryError(
                    f"Source compliance registry entry {source!r} is missing "
                    f"a non-empty {field}."
                )

        # These mirror the TypeScript loader so the same registry cannot be
        # "valid enough" for the collector but rejected by the publisher.
        if not isinstance(record.get("attributionRequired"), bool):
            raise ComplianceRegistryError(
                f"Source compliance registry entry {source!r} must declare a "
                "boolean attributionRequired."
            )
        if record.get("reviewedAt") is not None and (
            not isinstance(record["reviewedAt"], str)
            or not record["reviewedAt"].strip()
        ):
            raise ComplianceRegistryError(
                f"Source compliance registry entry {source!r} has an invalid "
                "reviewedAt."
            )
        label = record.get("attributionLabel")
        if label is not None and (
            not isinstance(label, str) or not label.strip()
        ):
            raise ComplianceRegistryError(
                f"Source compliance registry entry {source!r} has an invalid "
                "attributionLabel."
            )
        if record["attributionRequired"] and label is None:
            raise ComplianceRegistryError(
                f"Source compliance registry entry {source!r} requires "
                "attribution but has no attributionLabel."
            )

        registry[source] = record

    return registry


_CACHE: dict[str, dict[str, Any]] | None = None


def registry() -> dict[str, dict[str, Any]]:
    global _CACHE
    if _CACHE is None:
        _CACHE = load_registry()
    return _CACHE


def status(source: str) -> str | None:
    record = registry().get(source)
    return record.get("status") if record else None


def is_approved(source: str) -> bool:
    return status(source) == "approved"


def eligibility_error(source: str) -> str | None:
    """Return why a source may not be collected, or None when approved."""
    record = registry().get(source)

    if record is None:
        return (
            f'source "{source}" has no documented compliance review; add it to '
            "config/source-compliance.json with evidence before activation."
        )
    if record["status"] == "prohibited":
        return (
            f'source "{source}" is prohibited by its published terms '
            f'({record["termsUrl"]}); it must not be collected or published.'
        )
    if record["status"] == "unresolved":
        return (
            f'source "{source}" has an unresolved compliance status; '
            "permission must be established before collection or publication."
        )
    return None
