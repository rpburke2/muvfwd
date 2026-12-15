"""Offline tests for source compliance governance.

Run from the repository root:

    python -m unittest discover -s scrapers/tests -v
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import compliance
import run
import sources

APPROVED = {
    "greenhouse",
    "lever",
    "ashby",
    "remoteok",
    "weworkremotely",
    "jobicy",
    "himalayas",
}

UNRESOLVED = {
    "workable",
    "personio",
    "teamtailor",
    "recruitee",
    "smartrecruiters",
    "adzuna",
    "usajobs",
}


class RegistryTests(unittest.TestCase):
    def setUp(self):
        compliance._CACHE = None
        self.addCleanup(setattr, compliance, "_CACHE", None)

    def test_repository_registry_records_every_active_provider(self):
        registry = compliance.load_registry()

        self.assertTrue(APPROVED.issubset(registry))
        for source in APPROVED:
            self.assertEqual(registry[source]["status"], "approved")
            self.assertTrue(registry[source]["termsUrl"].strip())
            self.assertTrue(registry[source]["evidence"].strip())

        self.assertEqual(registry["remotive"]["status"], "prohibited")
        for source in UNRESOLVED:
            self.assertEqual(registry[source]["status"], "unresolved")

    def test_remotive_is_prohibited_even_though_it_requires_attribution(self):
        self.assertTrue(compliance.load_registry()["remotive"]["attributionRequired"])
        self.assertFalse(compliance.is_approved("remotive"))
        self.assertIn(
            "prohibited by its published terms",
            compliance.eligibility_error("remotive"),
        )

    def test_approved_source_has_no_eligibility_error(self):
        for source in APPROVED:
            self.assertIsNone(compliance.eligibility_error(source))

    def test_unreviewed_source_is_denied(self):
        self.assertIsNone(compliance.status("mystery-board"))
        self.assertFalse(compliance.is_approved("mystery-board"))
        self.assertIn(
            "no documented compliance review",
            compliance.eligibility_error("mystery-board"),
        )

    def test_unresolved_source_is_denied(self):
        for source in UNRESOLVED:
            self.assertIn(
                "unresolved compliance status",
                compliance.eligibility_error(source),
            )

    def _write(self, payload):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        path = Path(temporary.name) / "source-compliance.json"
        text = payload if isinstance(payload, str) else json.dumps(payload)
        path.write_text(text, encoding="utf-8")
        return path

    def test_malformed_registry_fails_closed(self):
        good = {
            "displayName": "Acme",
            "status": "approved",
            "decision": "retain",
            "thirdPartyCollection": "permitted",
            "republication": "permitted",
            "attributionRequired": False,
            "termsUrl": "https://example.com/terms",
            "evidence": "Public API allows syndication.",
            "applicationLinkPolicy": "Use the provider URL.",
            "reviewedAt": "2026-12-15",
        }
        missing_decision = {
            key: value for key, value in good.items() if key != "decision"
        }

        cases = [
            ("{not json", "invalid JSON"),
            ({"sources": {}}, "non-empty sources object"),
            ({"sources": {"Acme": good}}, "invalid source key"),
            ({"sources": {"acme": dict(good, status="permitted")}}, "invalid"),
            ({"sources": {"acme": dict(good, evidence="")}}, "evidence"),
            ({"sources": {"acme": dict(good, termsUrl="")}}, "termsUrl"),
            ({"sources": {"acme": "approved"}}, "must be an object"),
            ({"sources": {"acme": missing_decision}}, "decision"),
            (
                {"sources": {"acme": dict(
                    good, attributionRequired="yes",
                )}},
                "attributionRequired",
            ),
            (
                {"sources": {"acme": dict(
                    good, attributionRequired=True,
                )}},
                "attributionLabel",
            ),
        ]

        for payload, expected in cases:
            with self.subTest(expected=expected):
                with self.assertRaises(compliance.ComplianceRegistryError) as raised:
                    compliance.load_registry(self._write(payload))
                self.assertIn(expected, str(raised.exception))

    def test_missing_registry_fails_closed(self):
        with self.assertRaises(compliance.ComplianceRegistryError) as raised:
            compliance.load_registry(Path("does-not-exist.json"))
        self.assertIn("missing", str(raised.exception))


class BoardSelectionTests(unittest.TestCase):
    def _board(self, key, fn, name=None):
        return sources.Board(key, name or key, fn)

    def test_every_configured_board_has_a_compliance_record(self):
        registry = compliance.load_registry()
        keys = {board.key for board in sources.BOARDS}

        self.assertNotIn("remotive", keys)
        for key in keys:
            self.assertIn(
                key,
                registry,
                f"{key} is configured but has no compliance review",
            )

        # Optional credential-gated feeds stay unresolved until reviewed; the
        # collector skips them at runtime.
        for key in ("adzuna", "usajobs"):
            self.assertEqual(registry[key]["status"], "unresolved")

    def test_prohibited_board_is_skipped_before_any_fetch(self):
        fetched = []

        def fetcher():
            fetched.append(True)
            return []

        board = self._board("remotive", fetcher, "Remotive")

        with mock.patch.object(sources, "BOARDS", [board]):
            selected, skipped = run.select_boards(
                only=None,
                scheduled=False,
                now=datetime.now(timezone.utc),
            )

        self.assertEqual(selected, [])
        self.assertEqual(fetched, [])
        self.assertEqual(len(skipped), 1)
        self.assertEqual(skipped[0].status, "skipped")
        reason = skipped[0].errors[0]["message"]
        self.assertIn("not an approved source", reason)
        self.assertIn("prohibited", reason)

    def test_unresolved_board_is_skipped_and_approved_board_is_selected(self):
        approved = self._board("jobicy", lambda: [], "Jobicy")
        unresolved = self._board("workable", lambda: [], "Workable")

        with mock.patch.object(sources, "BOARDS", [approved, unresolved]):
            selected, skipped = run.select_boards(
                only=None,
                scheduled=False,
                now=datetime.now(timezone.utc),
            )

        self.assertEqual([board.key for board in selected], ["jobicy"])
        self.assertEqual(len(skipped), 1)
        reason = skipped[0].errors[0]["message"]
        self.assertIn("Workable", reason)
        self.assertIn("unresolved", reason)


class RegistryActivationTests(unittest.TestCase):
    def _write_companies(self, rows):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        path = Path(temporary.name) / "companies.json"
        path.write_text(json.dumps(rows), encoding="utf-8")
        return path

    def test_load_companies_rejects_unresolved_ats(self):
        path = self._write_companies([
            {"name": "Acme", "ats": "smartrecruiters", "slug": "acme"},
        ])

        with self.assertRaises(ValueError) as raised:
            run.load_companies(path)
        self.assertIn("unresolved compliance status", str(raised.exception))

    def test_shadow_candidates_reject_unresolved_ats(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "candidates.json"
            path.write_text(json.dumps({
                "candidates": [{
                    "name": "Acme",
                    "status": "found",
                    "ats": "smartrecruiters",
                    "slug": "acme",
                    "confidence": "verified",
                }],
            }), encoding="utf-8")

            with self.assertRaises(ValueError) as raised:
                run.load_shadow_candidates(path)
            self.assertIn("unresolved compliance status", str(raised.exception))

    def test_shadow_candidates_accept_approved_ats(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "candidates.json"
            path.write_text(json.dumps({
                "candidates": [{
                    "name": "Acme",
                    "status": "found",
                    "ats": "ashby",
                    "slug": "acme",
                    "confidence": "verified",
                }],
            }), encoding="utf-8")

            rows = run.load_shadow_candidates(path)

        self.assertEqual(rows, [{"name": "Acme", "ats": "ashby", "slug": "acme"}])


if __name__ == "__main__":
    unittest.main()
