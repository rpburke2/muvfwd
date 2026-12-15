"""Offline tests for the standalone collector.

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

import artifact
import discover
import enrich
import run
import sources


class LiveNetworkForbidden(BaseException):
    """Escapes production ``except Exception`` handlers so online tests fail loudly."""


_OFFLINE_GUARDS = []


def setUpModule():
    """Fail fast if a test accidentally reaches the network."""
    _OFFLINE_GUARDS.append(mock.patch.object(
        sources,
        "get",
        side_effect=LiveNetworkForbidden("Offline test attempted a live HTTP request."),
    ))
    _OFFLINE_GUARDS.append(mock.patch.object(
        sources.requests.sessions.Session,
        "request",
        side_effect=LiveNetworkForbidden("Offline test attempted a live HTTP request."),
    ))
    for guard in _OFFLINE_GUARDS:
        guard.start()


def tearDownModule():
    for guard in reversed(_OFFLINE_GUARDS):
        guard.stop()
    _OFFLINE_GUARDS.clear()


def sample_job(
    external_id="job-1",
    *,
    source="test",
    board_id="test:all",
    board_name="Test Board",
    title="Senior React Developer",
    company="Acme",
    url="https://example.com/jobs/1?utm_source=test",
    description="Build UIs with React and TypeScript. $130,000 - $160,000",
    posted="2026-12-01T00:00:00Z",
    raw=None,
    **overrides,
):
    fields = dict(
        external_id=external_id,
        title=title,
        company=company,
        url=url,
        source=source,
        source_board_id=board_id,
        source_board_name=board_name,
        location="Anywhere",
        posted=posted,
        description=description,
        tags=["Engineering"],
        remote=True,
        salary_min=130000,
        salary_max=160000,
        salary_currency="USD",
        raw=raw if raw is not None else {"providerId": external_id},
    )
    fields.update(overrides)
    return sources.make_job(**fields)


def make_board(fn, key="test", name="Test Board"):
    return sources.Board(key, name, fn)


class ClassifyTests(unittest.TestCase):
    def test_tech_titles(self):
        cases = {
            "Senior Software Engineer (Backend)": "software",
            "Front-End Developer": "software",
            "Full Stack Engineer, Payments": "software",
            "iOS Engineer": "software",
            "Staff Software Engineer": "software",
            "Software Development Engineer II": "software",
            "Machine Learning Engineer": "data-ai",
            "Software Engineer, Machine Learning": "data-ai",
            "Data Scientist": "data-ai",
            "Data Engineer": "data-ai",
            "Analytics Engineer": "data-ai",
            "Site Reliability Engineer": "devops",
            "DevOps Engineer": "devops",
            "Cloud Architect": "devops",
            "Security Engineer": "security",
            "Application Security Engineer": "security",
            "Penetration Tester": "security",
            "Senior Product Designer": "design",
            "UX Researcher": "design",
            "UI/UX Designer": "design",
            "Product Manager, Growth": "product",
            "Technical Program Manager": "product",
            "QA Engineer": "qa",
            "Software Engineer in Test": "qa",
            "IT Support Specialist": "it",
            "Systems Administrator": "it",
            "Help Desk Technician": "it",
            "Solutions Engineer": "solutions",
            "Developer Advocate": "solutions",
            "Engineering Manager": "eng-management",
            "Director of Engineering": "eng-management",
        }
        for title, expected in cases.items():
            self.assertEqual(enrich.classify(enrich.norm_title(title)), expected, title)

    def test_non_tech_titles_are_dropped(self):
        for title in ["Registered Nurse", "Account Executive", "Mechanical Engineer",
                      "Security Guard", "Brand Product Manager", "Warehouse Associate",
                      "Data Entry Clerk", "Marketing Manager", "Civil Engineer", "Recruiter"]:
            self.assertIsNone(enrich.classify(enrich.norm_title(title)), title)

    def test_team_name_rescues_generic_titles(self):
        code = "You will write Python and TypeScript services on AWS."
        classify = lambda title, hint="", desc="": enrich.classify(
            enrich.norm_title(title), hint, desc
        )
        self.assertEqual(classify("Staff Engineer", "Engineering", code), "software")
        self.assertIsNone(classify("Staff Engineer", "Engineering", "Maintain the plant's boilers."))
        self.assertIsNone(classify("Engineer", "Sales"))
        self.assertEqual(classify("Designer", "Product Design"), "design")
        self.assertIsNone(classify("Designer", "Marketing"))
        self.assertIsNone(classify("Mechanical Engineer", "Engineering", code))


class FieldTests(unittest.TestCase):
    def test_seniority(self):
        s = lambda t, c="software": enrich.seniority(enrich.norm_title(t), c)
        self.assertEqual(s("Software Engineering Intern"), "intern")
        self.assertEqual(s("Junior Developer"), "entry")
        self.assertEqual(s("Software Engineer I"), "entry")
        self.assertEqual(s("Software Engineer II"), "mid")
        self.assertEqual(s("Sr. Software Engineer"), "senior")
        self.assertEqual(s("Staff Software Engineer"), "lead")
        self.assertEqual(s("Tech Lead", "eng-management"), "lead")
        self.assertEqual(s("Engineering Manager", "eng-management"), "manager")
        self.assertEqual(s("Director of Product", "product"), "manager")
        self.assertEqual(s("Product Manager", "product"), "mid")

    def test_work_mode(self):
        self.assertEqual(enrich.work_mode(False, "Remote - US", "x", ""), "remote")
        self.assertEqual(enrich.work_mode(False, "Austin, TX (Hybrid)", "x", ""), "hybrid")
        self.assertEqual(enrich.work_mode(True, "", "x", ""), "remote")
        self.assertIsNone(enrich.work_mode(False, "Austin, TX", "x", "Come to the office."))

    def test_salary(self):
        self.assertEqual(enrich.extract_salary("Pay range: $120,000 - $150,000 USD"), (120000, 150000))
        self.assertEqual(enrich.extract_salary("Salary $120k to $150k"), (120000, 150000))
        self.assertEqual(enrich.extract_salary("We pay $45 - $60 per hour"), (None, None))
        self.assertEqual(enrich.extract_salary("Bonus of $5,000 - $90,000 total"), (None, None))

    def test_skills(self):
        skills = enrich.extract_skills("We use Python, React, PostgreSQL, AWS, C++ and Node.js. Not javascripty.")
        for expected in ["Python", "React", "PostgreSQL", "AWS", "C++", "Node.js"]:
            self.assertIn(expected, skills)
        self.assertNotIn("SQL", skills)
        self.assertNotIn("Java", skills)
        self.assertNotIn("JavaScript", skills)

    def test_dedupe_key_matches_across_sources(self):
        a = enrich.dedupe_key("Acme, Inc.", "Senior Software Engineer", "Austin, TX", None)
        b = enrich.dedupe_key("ACME", "Senior Software Engineer", "Austin, Texas, United States", None)
        c = enrich.dedupe_key("Acme", "Senior Software Engineer", "Remote - US", "remote")
        d = enrich.dedupe_key("Acme", "Senior Software Engineer", "Anywhere", "remote")
        self.assertEqual(a, b)
        self.assertEqual(c, d)
        self.assertNotEqual(a, c)

    def test_url_normalizing_keeps_job_ids(self):
        self.assertEqual(
            enrich.normalize_url("https://x.com/jobs?gh_jid=123&utm_source=a#frag"),
            "https://x.com/jobs?gh_jid=123",
        )

    def test_optional_enrichment_reads_normalized_job(self):
        job = sample_job(source="remotive", board_id="remotive:all", board_name="Remotive")
        row = enrich.build_row(job, 2, False)
        self.assertEqual(
            (row["category"], row["seniority"], row["work_mode"]),
            ("software", "senior", "remote"),
        )
        self.assertEqual((row["salary_min"], row["salary_max"]), (130000, 160000))
        self.assertEqual(row["url"], "https://example.com/jobs/1")

        job["title"] = "Nurse"
        self.assertIsNone(enrich.build_row(job, 2, False))


class MakeJobFieldTests(unittest.TestCase):
    def test_employment_type_keeps_valid_strings_and_trims_whitespace(self):
        for value, expected in {
            "Full-time": "Full-time",
            "  Full-time  ": "Full-time",
            "\tContract\n": "Contract",
        }.items():
            with self.subTest(value=value):
                job = sample_job(employment_type=value)
                self.assertIsNotNone(job)
                self.assertEqual(job["employmentType"], expected)

    def test_employment_type_turns_empty_and_null_into_none(self):
        for value in (None, "", "   ", "\t\n"):
            with self.subTest(value=value):
                job = sample_job(employment_type=value)
                self.assertIsNotNone(job)
                self.assertIsNone(job["employmentType"])

    def test_employment_type_rejects_non_string_provider_values(self):
        for value in (
            ["Full-time"],
            {"label": "Full-time"},
            1,
            1.5,
            True,
            False,
        ):
            with self.subTest(value=value):
                job = sample_job(employment_type=value)
                self.assertIsNotNone(job)
                self.assertIsNone(job["employmentType"])
                self.assertEqual(job["title"], "Senior React Developer")
                self.assertEqual(job["source"], "test")
                self.assertEqual(job["externalId"], "job-1")

    def test_other_optional_string_fields_are_normalized(self):
        job = sample_job(
            workplace_type={"label": "remote"},
            salary_currency=123,
            department=["Engineering"],
            remote=False,
        )

        self.assertIsNotNone(job)
        self.assertIsNone(job["workplaceType"])
        self.assertIsNone(job["salaryCurrency"])
        self.assertIsNone(job["department"])

    def test_optional_strings_preserve_valid_values(self):
        job = sample_job(
            workplace_type=" hybrid ",
            salary_currency=" USD ",
            department=" Engineering ",
        )

        self.assertEqual(job["workplaceType"], "hybrid")
        self.assertEqual(job["salaryCurrency"], "USD")
        self.assertEqual(job["department"], "Engineering")


class ArtifactTests(unittest.TestCase):
    def test_successful_collection_contract(self):
        job = sample_job()
        result = run.collect_sources([make_board(lambda: [job])], [])
        payload = run.build_artifact(result)

        self.assertEqual(payload["schemaVersion"], artifact.SCHEMA_VERSION)
        self.assertEqual(payload["artifactType"], "collection")
        self.assertEqual(payload["collector"]["name"], artifact.COLLECTOR_NAME)
        self.assertEqual(payload["sourceResults"][0]["status"], "success")
        self.assertEqual(payload["sourceResults"][0]["jobCount"], 1)
        self.assertEqual(payload["sourceResults"][0]["fetchedCount"], 1)
        self.assertEqual(payload["sourceResults"][0]["errors"], [])
        self.assertEqual(len(payload["jobs"]), 1)

        collected = payload["jobs"][0]
        for field in artifact.REQUIRED_JOB_FIELDS:
            self.assertIn(field, collected)
        self.assertEqual(collected["externalId"], "job-1")
        self.assertEqual(collected["source"], "test")
        self.assertEqual(collected["sourceBoardId"], "test:all")
        self.assertEqual(collected["raw"], {"providerId": "job-1"})
        self.assertEqual(collected["url"], "https://example.com/jobs/1")
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_malformed_optional_strings_still_produce_valid_artifacts(self):
        job = sample_job(
            employment_type={"label": "Full-time"},
            workplace_type=["remote"],
            salary_currency={"code": "USD"},
            department=42,
            remote=False,
        )
        result = run.collect_sources([make_board(lambda: [job])], [])
        payload = run.build_artifact(result)

        collected = payload["jobs"][0]
        self.assertIsNone(collected["employmentType"])
        self.assertIsNone(collected["workplaceType"])
        self.assertIsNone(collected["salaryCurrency"])
        self.assertIsNone(collected["department"])
        self.assertEqual(collected["title"], "Senior React Developer")
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_failed_source_is_not_successful_empty(self):
        def fail():
            raise RuntimeError("provider unavailable")

        result = run.collect_sources([make_board(fail)], [])[0]
        payload = run.build_artifact([result])

        self.assertEqual(result.status, "failed")
        self.assertEqual(result.jobs, [])
        self.assertEqual(result.errors[0]["type"], "RuntimeError")
        self.assertEqual(payload["sourceResults"][0]["jobCount"], 0)
        self.assertNotEqual(payload["sourceResults"][0]["status"], "success")

    def test_partial_source_keeps_jobs_and_errors(self):
        job = sample_job()

        def partial():
            raise sources.PartialSourceError(
                "one feed failed",
                [job],
                ["feed-a: timeout"],
            )

        result = run.collect_sources([make_board(partial)], [])[0]

        self.assertEqual(result.status, "partial")
        self.assertEqual(len(result.jobs), 1)
        self.assertEqual(result.errors[0]["message"], "feed-a: timeout")
        self.assertEqual(result.fetched_count, 1)

    def test_malformed_provider_payload_is_failed_not_empty(self):
        board = make_board(sources.remotive, key="remotive", name="Remotive")

        with mock.patch.object(sources, "get_json", return_value={}):
            result = run.collect_sources([board], [])[0]

        self.assertEqual(result.status, "failed")
        self.assertEqual(result.jobs, [])
        self.assertNotEqual(result.status, "empty")
        self.assertEqual(result.errors[0]["type"], "ValueError")

    def test_duplicate_company_boards_are_isolated(self):
        job = sample_job(
            "lever-1",
            source="lever",
            board_id="lever:acme",
            board_name="Acme",
            company="Acme",
        )

        with mock.patch.object(
            sources,
            "fetch_company",
            return_value=("lever", "acme", [job]),
        ):
            results = run.collect_sources(
                [],
                [{"name": "Acme"}, {"name": "Acme"}],
            )

        payload = run.build_artifact(results)

        self.assertEqual([result.status for result in results], ["success", "skipped"])
        self.assertTrue(results[1].source_board_id.startswith("duplicate:"))
        self.assertEqual(len(payload["jobs"]), 1)
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_duplicate_boards_keep_the_result_with_jobs(self):
        job = sample_job(
            "lever-1",
            source="lever",
            board_id="lever:acme",
            board_name="Acme",
            company="Acme",
        )
        now = run.utc_now()

        def result(status, jobs, errors):
            return run.CollectionResult(
                source="lever",
                source_board_id="lever:acme",
                source_board_name="Acme",
                source_type="company-board",
                rank=1,
                full_coverage=False,
                status=status,
                started_at=now,
                finished_at=now,
                duration_ms=0,
                fetched_count=len(jobs),
                jobs=list(jobs),
                errors=list(errors),
            )

        failed = result("failed", [], [{
            "scope": "source",
            "type": "RuntimeError",
            "message": "temporary failure",
        }])
        success = result("success", [job], [])

        results = run._isolate_duplicate_boards([failed, success])
        payload = run.build_artifact(results)

        self.assertEqual(results[0].status, "skipped")
        self.assertEqual(results[1].status, "success")
        self.assertEqual(len(payload["jobs"]), 1)
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_partial_source_does_not_claim_full_coverage(self):
        job = sample_job()

        def partial():
            raise sources.PartialSourceError("one feed failed", [job], ["feed-a: timeout"])

        board = make_board(partial)
        board = sources.Board(
            board.key,
            board.name,
            board.fn,
            full_coverage=True,
        )
        result = run.collect_sources([board], [])[0]

        self.assertEqual(result.status, "partial")
        self.assertFalse(result.full_coverage)

    def test_empty_company_board_keeps_full_coverage(self):
        with mock.patch.object(
            sources,
            "fetch_company",
            return_value=("lever", "acme", []),
        ):
            result = run.collect_company({"name": "Acme"})

        payload = run.build_artifact([result])

        self.assertEqual(result.status, "empty")
        self.assertTrue(result.full_coverage)
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_empty_source_is_not_success(self):
        result = run.collect_sources([make_board(lambda: [])], [])[0]
        self.assertEqual(result.status, "empty")
        self.assertTrue(result.warnings)
        self.assertEqual(result.errors, [])

    def test_malformed_record_is_reported_as_partial(self):
        good = sample_job("good")
        malformed = {"title": "No identity"}

        result = run.collect_sources([make_board(lambda: [malformed, good])], [])[0]

        self.assertEqual(result.status, "partial")
        self.assertEqual(len(result.jobs), 1)
        self.assertTrue(any("missing" in warning for warning in result.warnings))

    def test_wrong_board_identity_is_reported(self):
        wrong = sample_job(source="other", board_id="other:all", board_name="Other")

        result = run.collect_sources([make_board(lambda: [wrong])], [])[0]

        self.assertEqual(result.status, "failed")
        self.assertEqual(result.jobs, [])
        self.assertTrue(any("reported source" in warning for warning in result.warnings))

    def test_company_result_preserves_board_identity(self):
        job = sample_job(
            "job-2",
            source="lever",
            board_id="lever:acme",
            board_name="Acme",
            company="Acme",
        )

        with mock.patch.object(
            sources,
            "fetch_company",
            return_value=("lever", "acme", [job]),
        ):
            result = run.collect_company({"name": "Acme", "ats": "lever", "slug": "acme"})

        self.assertEqual(result.status, "success")
        self.assertEqual(result.source, "lever")
        self.assertEqual(result.source_board_id, "lever:acme")
        self.assertTrue(result.full_coverage)

    def test_company_partial_result_keeps_jobs_and_board_identity(self):
        job = sample_job(
            "job-2",
            source="smartrecruiters",
            board_id="smartrecruiters:acme",
            board_name="Acme",
            company="Acme",
        )
        failure = sources.PartialSourceError(
            "later page failed",
            [job],
            ["posting S2 description: timeout"],
            source="smartrecruiters",
            slug="acme",
        )

        with mock.patch.object(sources, "fetch_company", side_effect=failure):
            result = run.collect_company({"name": "Acme"})

        self.assertEqual(result.status, "partial")
        self.assertEqual(result.source_board_id, "smartrecruiters:acme")
        self.assertEqual(len(result.jobs), 1)
        self.assertFalse(result.full_coverage)
        self.assertEqual(
            result.errors[0]["message"],
            "posting S2 description: timeout",
        )

    def test_unresolved_company_failure_is_recorded(self):
        with mock.patch.object(
            sources,
            "fetch_company",
            side_effect=LookupError("no public job board found for this name"),
        ):
            result = run.collect_company({"name": "Mystery Co"})

        self.assertEqual(result.status, "failed")
        self.assertEqual(result.source_board_id, "unresolved:mystery-co")
        self.assertEqual(result.errors[0]["type"], "LookupError")

    def test_configured_company_failure_keeps_its_board_identity(self):
        with mock.patch.object(
            sources,
            "fetch_company",
            side_effect=RuntimeError("provider unavailable"),
        ):
            result = run.collect_company(
                {"name": "Acme", "ats": "lever", "slug": "acme"}
            )

        self.assertEqual(result.status, "failed")
        self.assertEqual(result.source, "lever")
        self.assertEqual(result.source_board_id, "lever:acme")
        self.assertFalse(result.full_coverage)

    def test_atomic_write_replaces_complete_file_and_cleans_temp(self):
        with tempfile.TemporaryDirectory() as temporary:
            target = Path(temporary) / "nested" / "collection.json"
            artifact.write_json_atomically(target, {"schemaVersion": 1})
            self.assertEqual(json.loads(target.read_text(encoding="utf-8")), {"schemaVersion": 1})

            with self.assertRaises(TypeError):
                artifact.write_json_atomically(target, {"bad": object()})

            self.assertEqual(json.loads(target.read_text(encoding="utf-8")), {"schemaVersion": 1})
            self.assertEqual(
                sorted(target.parent.glob("*.tmp"))
                + sorted(target.parent.glob(".*.tmp")),
                [],
            )

    def test_validate_artifact_rejects_bad_status_and_missing_identity(self):
        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"][0]["status"] = "ok"
        payload["jobs"][0]["externalId"] = ""

        errors = artifact.validate_artifact(payload)
        self.assertTrue(any("status must be one of" in error for error in errors))
        self.assertTrue(any("externalId must be a non-empty" in error for error in errors))

    def test_validate_artifact_rejects_incoherent_statuses_and_counts(self):
        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"][0]["warnings"].append("unexpected warning")
        self.assertTrue(
            any("success must not carry" in error for error in artifact.validate_artifact(payload))
        )

        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"][0]["status"] = "partial"
        self.assertTrue(
            any("partial must record" in error for error in artifact.validate_artifact(payload))
        )

        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"][0]["jobCount"] = 2
        self.assertTrue(
            any("jobCount is 2" in error for error in artifact.validate_artifact(payload))
        )

        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["jobs"][0]["source"] = "other"
        self.assertTrue(
            any("does not match" in error for error in artifact.validate_artifact(payload))
        )

        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"][0]["status"] = "failed"
        payload["sourceResults"][0]["jobCount"] = 0
        payload["sourceResults"][0]["warnings"] = []
        payload["jobs"] = []
        self.assertTrue(
            any("failed must record" in error for error in artifact.validate_artifact(payload))
        )

        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"][0]["status"] = "partial"
        payload["sourceResults"][0]["fullCoverage"] = True
        payload["sourceResults"][0]["warnings"] = ["one feed failed"]
        self.assertTrue(
            any(
                "fullCoverage may only be true" in error
                for error in artifact.validate_artifact(payload)
            )
        )

    def test_validate_artifact_rejects_duplicate_source_boards(self):
        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"].append(dict(payload["sourceResults"][0]))

        errors = artifact.validate_artifact(payload)
        self.assertTrue(any("sourceBoardId is duplicated" in error for error in errors))

    def test_validate_artifact_requires_timezone_aware_timestamps(self):
        payload = run.build_artifact(run.collect_sources([make_board(lambda: [sample_job()])], []))
        payload["sourceResults"][0]["startedAt"] = "2026-12-01"

        errors = artifact.validate_artifact(payload)
        self.assertTrue(any("startedAt must be an ISO-8601" in error for error in errors))


class DeduplicationTests(unittest.TestCase):
    def test_repeated_identity_keeps_the_most_complete_record(self):
        sparse = sample_job(
            "dup-1",
            description="",
            location="",
            tags=[],
            posted=None,
            salary_min=None,
            salary_max=None,
            raw={},
        )
        rich = sample_job(
            "dup-1",
            description="A much more complete description of the role.",
            tags=["Engineering", "Python"],
            department="Platform",
        )

        result = run.collect_sources([make_board(lambda: [sparse, rich, sparse])], [])[0]
        payload = run.build_artifact([result])

        self.assertEqual(len(result.jobs), 1)
        self.assertEqual(result.jobs[0]["description"], rich["description"])
        self.assertEqual(result.jobs[0]["department"], "Platform")
        self.assertEqual(result.jobs[0]["externalId"], "dup-1")
        self.assertEqual(payload["sourceResults"][0]["jobCount"], 1)
        self.assertEqual(payload["sourceResults"][0]["fetchedCount"], 3)
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_duplicate_tie_keeps_the_first_record_deterministically(self):
        first = sample_job("dup-2", url="https://example.com/first")
        second = sample_job("dup-2", url="https://example.com/second")

        result = run.collect_sources([make_board(lambda: [first, second])], [])[0]

        self.assertEqual(len(result.jobs), 1)
        self.assertEqual(result.jobs[0]["url"], "https://example.com/first")

    def test_duplicate_identity_across_results_keeps_the_most_complete_record(self):
        now = run.utc_now()

        def result(jobs):
            return run.CollectionResult(
                source="test",
                source_board_id="test:all",
                source_board_name="Test Board",
                source_type="job-board",
                rank=2,
                full_coverage=False,
                status="success",
                started_at=now,
                finished_at=now,
                duration_ms=0,
                fetched_count=len(jobs),
                jobs=list(jobs),
            )

        sparse = sample_job("shared", description="")
        complete = sample_job("shared", description="Complete description of the role.")
        unique = sample_job("unique")

        deduped = run._deduplicate_results([
            result([sparse, unique]),
            result([complete]),
        ])

        self.assertEqual(len(deduped[0].jobs), 2)
        self.assertEqual(deduped[0].jobs[0]["description"], complete["description"])
        self.assertEqual(deduped[0].jobs[1]["externalId"], "unique")
        self.assertEqual(deduped[1].jobs, [])

    def test_same_provider_id_on_different_boards_is_preserved(self):
        first = sample_job(
            "same-id",
            source="test",
            board_id="test:all",
            board_name="Test Board",
        )
        second = sample_job(
            "same-id",
            source="other",
            board_id="other:all",
            board_name="Other",
        )

        results = run.collect_sources([
            make_board(lambda: [first], key="test", name="Test Board"),
            make_board(lambda: [second], key="other", name="Other"),
        ], [])
        payload = run.build_artifact(results)

        self.assertEqual(len(payload["jobs"]), 2)
        self.assertEqual(
            {job["sourceBoardId"] for job in payload["jobs"]},
            {"test:all", "other:all"},
        )
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_weworkremotely_overlapping_feeds_are_deduplicated(self):
        item = (
            b"<item><title>Acme: Senior Python Developer</title>"
            b"<link>https://wwr/dup</link><guid>wwr-dup</guid>"
            b"<region>Anywhere</region>"
            b"<pubDate>Mon, 07 Dec 2026 10:00:00 +0000</pubDate>"
            b"<description>&lt;p&gt;Hi&lt;/p&gt;</description></item>"
        )
        rss = b"<rss><channel>" + item + b"</channel></rss>"
        board = make_board(
            sources.weworkremotely,
            key="weworkremotely",
            name="We Work Remotely",
        )

        with mock.patch.object(sources, "WWR_FEEDS", ["one", "two"]), \
                mock.patch.object(sources, "get", side_effect=[
                    FakeResponse(content=rss),
                    FakeResponse(content=rss),
                ]):
            results = run.collect_sources([board], [])
            payload = run.build_artifact(results)

        self.assertEqual(len(results[0].jobs), 1)
        self.assertEqual(payload["sourceResults"][0]["jobCount"], 1)
        self.assertEqual(payload["sourceResults"][0]["fetchedCount"], 2)
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_himalayas_overlapping_pages_are_deduplicated(self):
        job = {
            "guid": "himalayas-dup",
            "title": "Engineer",
            "companyName": "Acme",
            "applicationLink": "https://himalayas/dup",
            "description": "Build reliable systems.",
        }
        board = make_board(sources.himalayas, key="himalayas", name="Himalayas")

        with mock.patch.object(
            sources,
            "get_json",
            return_value={"jobs": [job] * 20},
        ):
            results = run.collect_sources([board], [])
            payload = run.build_artifact(results)

        self.assertEqual(len(results[0].jobs), 1)
        self.assertEqual(results[0].fetched_count, 200)
        self.assertEqual(payload["sourceResults"][0]["jobCount"], 1)
        self.assertEqual(len(payload["jobs"]), 1)
        self.assertEqual(artifact.validate_artifact(payload), [])

    def test_validate_artifact_rejects_duplicate_job_identities(self):
        payload = run.build_artifact(
            run.collect_sources([make_board(lambda: [sample_job()])], [])
        )
        payload["jobs"].append(dict(payload["jobs"][0]))
        payload["sourceResults"][0]["jobCount"] = 2

        errors = artifact.validate_artifact(payload)

        self.assertTrue(any("duplicates job identity" in error for error in errors))


class SourceParserTests(unittest.TestCase):
    def test_greenhouse_preserves_provider_identity(self):
        payload = {"jobs": [{
            "id": 123,
            "title": "Backend Engineer",
            "absolute_url": "https://g/1",
            "first_published": "2026-12-01T10:00:00Z",
            "location": {"name": "Remote"},
            "content": "&lt;p&gt;Build APIs&lt;/p&gt;",
            "departments": [{"name": "Engineering"}],
        }]}
        with mock.patch.object(sources, "get_json", return_value=payload):
            jobs = sources.fetch_greenhouse("acme", "Acme")

        self.assertEqual(jobs[0]["externalId"], "123")
        self.assertEqual(jobs[0]["source"], "greenhouse")
        self.assertEqual(jobs[0]["sourceBoardId"], "greenhouse:acme")
        self.assertEqual(jobs[0]["sourceBoardName"], "Acme")
        self.assertEqual(jobs[0]["description"], "Build APIs")
        self.assertEqual(jobs[0]["tags"], ["Engineering"])
        self.assertEqual(jobs[0]["raw"]["id"], 123)

    def test_lever_preserves_provider_identity(self):
        payload = [{
            "id": "lever-1",
            "text": "Designer",
            "hostedUrl": "https://l/1",
            "applyUrl": "https://l/1/apply",
            "createdAt": 1765000000000,
            "categories": {"location": "NYC", "team": "Design"},
            "descriptionPlain": "Design things",
            "workplaceType": "remote",
        }]
        with mock.patch.object(sources, "get_json", return_value=payload):
            jobs = sources.fetch_lever("acme", "Acme")

        self.assertEqual(jobs[0]["externalId"], "lever-1")
        self.assertEqual(jobs[0]["sourceBoardId"], "lever:acme")
        self.assertEqual(jobs[0]["applicationUrl"], "https://l/1/apply")
        self.assertEqual(jobs[0]["workplaceType"], "remote")

    def test_ashby_preserves_provider_identity_and_hides_unlisted(self):
        payload = {"jobs": [
            {"id": "ashby-1", "title": "SRE", "jobUrl": "https://a/1", "location": "SF",
             "isRemote": False, "descriptionPlain": "Run things",
             "publishedAt": "2026-11-30T00:00:00Z"},
            {"id": "ashby-2", "title": "Hidden", "jobUrl": "https://a/2", "isListed": False},
        ]}
        with mock.patch.object(sources, "get_json", return_value=payload):
            jobs = sources.fetch_ashby("acme", "Acme")

        self.assertEqual([job["externalId"] for job in jobs], ["ashby-1"])
        self.assertEqual(jobs[0]["sourceBoardId"], "ashby:acme")

    def test_ashby_counts_non_object_records_and_keeps_valid_jobs(self):
        payload = {"jobs": [
            {"id": "ashby-1", "title": "SRE", "jobUrl": "https://a/1", "location": "SF"},
            "not-a-job",
        ]}
        with mock.patch.object(sources, "get_json", return_value=payload):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.fetch_ashby("acme", "Acme")

        self.assertEqual(
            [job["externalId"] for job in raised.exception.jobs],
            ["ashby-1"],
        )

    def test_remoteok_counts_non_object_records_and_keeps_valid_jobs(self):
        payload = [
            {"id": "r1", "position": "SRE", "company": "Acme", "url": "https://r/1"},
            "not-a-job",
        ]
        with mock.patch.object(sources, "get_json", return_value=payload):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.remoteok()

        self.assertEqual(
            [job["externalId"] for job in raised.exception.jobs],
            ["r1"],
        )

    def test_remoteok_skips_only_leading_metadata_and_reports_bad_jobs(self):
        payload = [
            {"legal": "terms"},
            {"id": "r1", "position": "SRE", "company": "Acme", "url": "https://r/1"},
            {"id": "r2"},
        ]
        with mock.patch.object(sources, "get_json", return_value=payload):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.remoteok()

        self.assertEqual(
            [job["externalId"] for job in raised.exception.jobs],
            ["r1"],
        )
        self.assertTrue(raised.exception.errors)

    def test_smartrecruiters_malformed_detail_is_partial_without_losing_jobs(self):
        page = {
            "totalFound": 2,
            "content": [
                {
                    "id": "S1", "name": "Engineer", "company": {"name": "Acme"},
                    "jobAd": {"sections": {
                        "jobDescription": {"text": "Build systems."},
                    }},
                },
                {
                    "id": "S2", "name": "Engineer", "company": {"name": "Acme"},
                    "jobAd": "not-an-object",
                },
            ],
        }

        with mock.patch.object(
            sources,
            "get_json",
            side_effect=[page, ValueError("bad detail payload")],
        ):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.fetch_smartrecruiters("acme", "Acme")

        self.assertEqual(
            [job["externalId"] for job in raised.exception.jobs],
            ["S1", "S2"],
        )
        self.assertTrue(raised.exception.errors)

    def test_smartrecruiters_tolerates_non_object_nested_fields(self):
        page = {
            "totalFound": 1,
            "content": [{
                "id": "S1", "name": "Engineer",
                "company": "Acme", "location": "Remote",
                "department": "Engineering", "typeOfEmployment": "Full-time",
                "jobAd": {"sections": {
                    "jobDescription": {"text": "Build systems."},
                }},
            }],
        }

        with mock.patch.object(sources, "get_json", return_value=page):
            jobs = sources.fetch_smartrecruiters("acme", "Acme")

        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]["company"], "Acme")

    def test_workable_recruitee_smartrecruiters_identity(self):
        workable = {
            "name": "Acme",
            "jobs": [{
                "shortcode": "W1", "title": "Engineer", "url": "https://w/1",
                "city": "Austin", "country": "US", "published_on": "2026-12-01",
            }],
        }
        recruitee = {
            "company_name": "Acme",
            "offers": [{
                "id": 9, "title": "Engineer", "careers_url": "https://r/1",
                "location": "Remote", "published_at": "2026-12-01",
            }],
        }
        smart = {
            "totalFound": 1,
            "content": [{
                "id": "S1", "name": "Engineer", "releasedDate": "2026-12-01",
                "company": {"name": "Acme"},
                "location": {"city": "Austin", "region": "TX", "country": "us"},
                "department": {"label": "Engineering"},
                "jobAd": {"sections": {
                    "jobDescription": {"text": "<p>Build reliable systems.</p>"},
                }},
            }],
        }

        with mock.patch.object(sources, "get_json", side_effect=[workable, recruitee, smart]):
            workable_jobs = sources.fetch_workable("acme", "Acme")
            recruitee_jobs = sources.fetch_recruitee("acme", "Acme")
            smart_jobs = sources.fetch_smartrecruiters("acme", "Acme")

        self.assertEqual(workable_jobs[0]["externalId"], "W1")
        self.assertEqual(workable_jobs[0]["sourceBoardId"], "workable:acme")
        self.assertEqual(recruitee_jobs[0]["externalId"], "9")
        self.assertEqual(recruitee_jobs[0]["sourceBoardId"], "recruitee:acme")
        self.assertEqual(smart_jobs[0]["externalId"], "S1")
        self.assertEqual(smart_jobs[0]["sourceBoardId"], "smartrecruiters:acme")
        self.assertEqual(smart_jobs[0]["description"], "Build reliable systems.")

    def test_smartrecruiters_short_page_is_partial(self):
        payload = {
            "totalFound": 150,
            "content": [{
                "id": "S1", "name": "Engineer", "releasedDate": "2026-12-01",
                "company": {"name": "Acme"},
                "jobAd": {"sections": {
                    "jobDescription": {"text": "<p>Build reliable systems.</p>"},
                }},
            }],
        }

        with mock.patch.object(sources, "get_json", return_value=payload):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.fetch_smartrecruiters("acme", "Acme")

        self.assertEqual(len(raised.exception.jobs), 1)
        self.assertEqual(raised.exception.source, "smartrecruiters")
        self.assertEqual(raised.exception.slug, "acme")
        self.assertTrue(any("short page" in error for error in raised.exception.errors))

    def test_smartrecruiters_missing_total_is_not_full_coverage(self):
        payload = {
            "content": [{
                "id": "S1", "name": "Engineer", "releasedDate": "2026-12-01",
                "company": {"name": "Acme"},
                "jobAd": {"sections": {
                    "jobDescription": {"text": "<p>Build reliable systems.</p>"},
                }},
            }],
        }

        with mock.patch.object(sources, "get_json", return_value=payload):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.fetch_smartrecruiters("acme", "Acme")

        self.assertEqual(len(raised.exception.jobs), 1)
        self.assertTrue(
            any("totalFound" in error for error in raised.exception.errors)
        )

    def test_smartrecruiters_detail_fallback_preserves_description(self):
        posting = {
            "totalFound": 1,
            "content": [{
                "id": "S1", "name": "Engineer", "releasedDate": "2026-12-01",
                "company": {"name": "Acme"},
            }],
        }
        detail = {"jobAd": {"sections": {
            "jobDescription": {"text": "<p>Detailed description.</p>"},
        }}}

        with mock.patch.object(sources, "get_json", side_effect=[posting, detail]):
            jobs = sources.fetch_smartrecruiters("acme", "Acme")

        self.assertEqual(jobs[0]["description"], "Detailed description.")

    def test_job_board_preserves_raw_metadata(self):
        payload = {"jobs": [{
            "id": 44,
            "title": "Software Engineer",
            "company_name": "Acme",
            "url": "https://remotive/44",
            "candidate_required_location": "Remote",
            "publication_date": "2026-12-08T00:00:00Z",
            "description": "<p>Python</p>",
            "category": "Software Development",
            "tags": ["Python"],
        }]}
        with mock.patch.object(sources, "get_json", return_value=payload):
            jobs = sources.remotive()

        self.assertEqual(jobs[0]["externalId"], "44")
        self.assertEqual(jobs[0]["sourceBoardId"], "remotive:all")
        self.assertEqual(jobs[0]["raw"]["id"], 44)

    def test_fetchers_reject_missing_response_keys(self):
        cases = [
            ("remotive", sources.remotive),
            ("greenhouse", lambda: sources.fetch_greenhouse("acme", "Acme")),
            ("lever", lambda: sources.fetch_lever("acme", "Acme")),
            ("ashby", lambda: sources.fetch_ashby("acme", "Acme")),
            ("workable", lambda: sources.fetch_workable("acme", "Acme")),
            ("recruitee", lambda: sources.fetch_recruitee("acme", "Acme")),
        ]
        for label, fetcher in cases:
            with self.subTest(fetcher=label):
                with mock.patch.object(sources, "get_json", return_value={}):
                    with self.assertRaises(ValueError):
                        fetcher()

    def test_resolve_company_classifies_malformed_payload_as_error(self):
        with mock.patch.dict(
            sources.FETCHERS,
            {"greenhouse": sources.fetch_greenhouse},
            clear=True,
        ), mock.patch.object(sources, "get_json", return_value={}):
            with self.assertRaises(sources.CompanyResolutionError):
                sources.resolve_company("Acme")

    def test_resolve_company_returns_explicit_empty_board(self):
        def empty(slug, name=None):
            return []

        with mock.patch.dict(sources.FETCHERS, {"lever": empty}, clear=True):
            found = sources.resolve_company("Acme")

        self.assertEqual(found, ("lever", "acme", []))

    def test_provider_records_missing_identity_are_partial(self):
        good = {"id": 1, "title": "Engineer", "absolute_url": "https://g/1"}
        bad = {"id": 2}

        with mock.patch.object(
            sources,
            "get_json",
            return_value={"jobs": [good, bad]},
        ):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.fetch_greenhouse("acme", "Acme")

        self.assertEqual(len(raised.exception.jobs), 1)
        self.assertEqual(raised.exception.source, "greenhouse")

        with mock.patch.object(sources, "get_json", return_value={"jobs": [bad]}):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.fetch_greenhouse("acme", "Acme")

        self.assertEqual(raised.exception.jobs, [])

    def test_himalayas_later_page_failure_preserves_jobs(self):
        job = {
            "guid": "h1",
            "title": "Engineer",
            "companyName": "Acme",
            "applicationLink": "https://h/1",
        }

        with mock.patch.object(
            sources,
            "get_json",
            side_effect=[{"jobs": [job] * 20}, {}],
        ):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.himalayas()

        self.assertEqual(len(raised.exception.jobs), 20)
        self.assertTrue(raised.exception.errors)

    def test_himalayas_configured_cap_is_sampled_not_partial(self):
        job = {
            "guid": "h1",
            "title": "Engineer",
            "companyName": "Acme",
            "applicationLink": "https://h/1",
        }

        with mock.patch.object(
            sources,
            "get_json",
            return_value={"jobs": [job] * 20},
        ):
            jobs = sources.himalayas()

        self.assertEqual(len(jobs), 200)

    def test_smartrecruiters_later_malformed_page_preserves_jobs(self):
        def posting(index):
            return {
                "id": f"S{index}",
                "name": "Engineer",
                "company": {"name": "Acme"},
                "jobAd": {"sections": {
                    "jobDescription": {"text": "Build reliable systems."},
                }},
            }

        first = {
            "totalFound": 150,
            "content": [posting(index) for index in range(100)],
        }

        with mock.patch.object(
            sources,
            "get_json",
            side_effect=[first, {"content": "not-a-list"}],
        ):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.fetch_smartrecruiters("acme", "Acme")

        self.assertEqual(len(raised.exception.jobs), 100)
        self.assertEqual(raised.exception.source, "smartrecruiters")
        self.assertEqual(raised.exception.slug, "acme")

    def test_weworkremotely_partial_failure_is_not_silent(self):
        rss = (b"<rss><channel><item><title>Acme: Senior Python Developer</title>"
               b"<link>https://wwr/1</link><guid>wwr-1</guid><region>Anywhere</region>"
               b"<pubDate>Mon, 07 Dec 2026 10:00:00 +0000</pubDate>"
               b"<description>&lt;p&gt;Hi&lt;/p&gt;</description></item></channel></rss>")

        with mock.patch.object(sources, "WWR_FEEDS", ["one", "two"]), \
                mock.patch.object(sources, "get", side_effect=[
                    FakeResponse(content=rss),
                    sources.requests.RequestException("boom"),
                ]):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.weworkremotely()

        self.assertEqual(len(raised.exception.jobs), 1)
        self.assertEqual(raised.exception.jobs[0]["externalId"], "wwr-1")
        self.assertTrue(raised.exception.errors)

    def test_resolve_company_tries_platforms(self):
        def fake(slug, name=None):
            return [sources.make_job(
                external_id="1", title="Dev", company=name or "X",
                url="https://x/1", source="lever", source_board_id=f"lever:{slug}",
                source_board_name=name or "X",
            )]

        with mock.patch.dict(sources.FETCHERS, {
            "greenhouse": mock.Mock(side_effect=ValueError),
            "lever": fake,
        }, clear=True):
            ats, slug, jobs = sources.resolve_company("Acme Inc.")

        self.assertEqual((ats, slug), ("lever", "acme"))
        self.assertEqual(jobs[0]["sourceBoardId"], "lever:acme")

    def test_resolve_company_distinguishes_no_board_from_operational_failure(self):
        not_found = sources.requests.HTTPError(response=mock.Mock(status_code=404))
        with mock.patch.dict(sources.FETCHERS, {
            "greenhouse": mock.Mock(side_effect=not_found),
        }, clear=True):
            self.assertIsNone(sources.resolve_company("Acme Inc."))

        with mock.patch.dict(sources.FETCHERS, {
            "greenhouse": mock.Mock(side_effect=sources.requests.Timeout("slow")),
        }, clear=True):
            with self.assertRaises(sources.CompanyResolutionError) as raised:
                sources.resolve_company("Acme Inc.")
        self.assertTrue(raised.exception.failures)

    def test_resolve_company_propagates_partial_with_board_identity(self):
        partial = sources.PartialSourceError(
            "later page failed",
            [sample_job("s1", source="smartrecruiters", board_id="smartrecruiters:acme", board_name="Acme")],
            ["page 2: timeout"],
        )

        def fail(slug, name=None):
            raise partial

        with mock.patch.dict(sources.FETCHERS, {"smartrecruiters": fail}, clear=True):
            with self.assertRaises(sources.PartialSourceError) as raised:
                sources.resolve_company("Acme Inc.")

        self.assertEqual(raised.exception.source, "smartrecruiters")
        self.assertEqual(raised.exception.slug, "acme")
        self.assertEqual(len(raised.exception.jobs), 1)

    def test_board_schedule_slots(self):
        board = sources.Board("x", "X", None, every_hours=12)
        due = lambda h: board.due(datetime(2026, 12, 10, h, 20, tzinfo=timezone.utc))
        self.assertTrue(due(0) and due(1) and due(12) and due(14))
        self.assertFalse(due(3) or due(6) or due(9) or due(15) or due(21))

    def test_error_text_redacts_credentials(self):
        text = sources.short_error(
            "500 Server Error for url: https://api.example.test/jobs?"
            "app_id=abc123&app_key=secret-key&what=engineer "
            "Authorization: Bearer top-secret https://user:pass@example.test/x "
            '{"app_key": "json-secret", "token": "json-token"}'
        )
        self.assertNotIn("abc123", text)
        self.assertNotIn("secret-key", text)
        self.assertNotIn("top-secret", text)
        self.assertNotIn("user:pass", text)
        self.assertNotIn("json-secret", text)
        self.assertNotIn("json-token", text)
        self.assertIn("[redacted]", text)


class CompanyRegistryTests(unittest.TestCase):
    def _write(self, payload):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        path = Path(temporary.name) / "companies.json"
        path.write_text(json.dumps(payload), encoding="utf-8")
        return path

    def test_repository_company_registry_uses_verified_ats_definitions(self):
        companies = run.load_companies()

        self.assertEqual(len(companies), 16)
        self.assertEqual(
            [
                (row["name"], row["ats"], row["slug"])
                for row in companies
            ],
            [
                ("Figma", "greenhouse", "figma"),
                ("Stripe", "greenhouse", "stripe"),
                ("Airbnb", "greenhouse", "airbnb"),
                ("Duolingo", "greenhouse", "duolingo"),
                ("Discord", "greenhouse", "discord"),
                ("Webflow", "ashby", "webflow"),
                ("Asana", "greenhouse", "asana"),
                ("Linear", "ashby", "linear"),
                ("CircleCI", "greenhouse", "circleci"),
                ("Oddball", "greenhouse", "oddball"),
                ("Bitwarden", "greenhouse", "bitwarden"),
                ("Docker", "ashby", "docker"),
                ("6sense", "greenhouse", "6sense"),
                ("Mercury", "greenhouse", "mercury"),
                ("Upstart", "greenhouse", "upstart"),
                ("Smartsheet", "greenhouse", "smartsheet"),
            ],
        )
        self.assertNotIn("Spotify", {row["name"] for row in companies})

    def test_name_only_and_malformed_entries_fail_closed(self):
        cases = [
            (["Figma"], "must be an object with name, ats, and slug"),
            ([{"name": "Figma", "ats": "greenhouse"}], "slug must be a non-empty string"),
            ([{"name": "Figma", "slug": "figma"}], "ats must be a non-empty string"),
            ([{"name": "", "ats": "greenhouse", "slug": "figma"}], "name must be a non-empty string"),
            ([{"name": "Figma", "ats": "unknown", "slug": "figma"}], "is not supported"),
            ([{"name": "Figma", "ats": "greenhouse", "slug": "Bad Slug"}], "must use lowercase letters"),
            ([{"name": "Figma", "ats": "greenhouse", "slug": "figma", "extra": 1}], "unknown field"),
        ]

        for payload, expected in cases:
            with self.subTest(payload=payload):
                with self.assertRaises(ValueError) as raised:
                    run.load_companies(self._write(payload))
                self.assertIn(expected, str(raised.exception))

    def test_duplicate_companies_fail_closed(self):
        with self.assertRaises(ValueError) as raised:
            run.load_companies(self._write([
                {"name": "Figma", "ats": "greenhouse", "slug": "figma"},
                {"name": "Figma Inc", "ats": "greenhouse", "slug": "figma"},
            ]))
        self.assertIn("duplicate company board", str(raised.exception))

        with self.assertRaises(ValueError) as raised:
            run.load_companies(self._write([
                {"name": "Figma", "ats": "greenhouse", "slug": "figma"},
                {"name": "figma", "ats": "ashby", "slug": "figma"},
            ]))
        self.assertIn("duplicate company name", str(raised.exception))

    def test_invalid_registry_json_and_shape_fail_closed(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        path = Path(temporary.name) / "companies.json"

        path.write_text("{not json", encoding="utf-8")
        with self.assertRaises(ValueError) as raised:
            run.load_companies(path)
        self.assertIn("contains invalid JSON", str(raised.exception))

        path.write_text(json.dumps({"name": "Figma"}), encoding="utf-8")
        with self.assertRaises(ValueError) as raised:
            run.load_companies(path)
        self.assertIn("must contain a JSON array", str(raised.exception))

    def test_cli_refuses_invalid_company_registry_before_collection(self):
        with mock.patch.object(run, "load_companies", side_effect=ValueError("bad registry")):
            with mock.patch("sys.stderr") as stderr:
                code = run.main(["--only", "companies", "--dry-run"])

        self.assertEqual(code, 1)
        self.assertTrue(stderr.write.called)


class FakeResponse:
    def __init__(self, payload=None, content=b""):
        self.payload = payload
        self.content = content

    def json(self):
        return self.payload

    def raise_for_status(self):
        pass


class DiscoveryTests(unittest.TestCase):
    def test_aggregator_evidence_groups_and_excludes_direct_boards(self):
        jobs = [
            sample_job(
                "a1", source="remotive", board_id="remotive:all",
                board_name="Remotive", company="Acme",
                url="https://acme.com/jobs/1",
                description="Apply at https://www.acme.com/careers",
            ),
            sample_job(
                "a2", source="remotive", board_id="remotive:all",
                board_name="Remotive", company="Acme, Inc.",
                url="https://acme.com/jobs/2",
                description="See https://acme.com/jobs",
            ),
            sample_job(
                "d1", source="greenhouse", board_id="greenhouse:globex",
                board_name="Globex", company="Globex",
            ),
        ]
        companies = discover.aggregator_evidence(jobs, known_names={"globex"})
        self.assertEqual([company["name"] for company in companies], ["Acme"])
        self.assertEqual(companies[0]["jobCount"], 2)
        self.assertEqual(companies[0]["sources"], ["remotive"])
        self.assertEqual(companies[0]["domainHints"][0], "acme.com")

    def test_select_cohort_uses_five_and_ten_thresholds(self):
        companies = [
            {"name": "Ten", "key": "ten", "jobCount": 10, "sources": [], "titles": [], "domainHints": []},
            {"name": "Five", "key": "five", "jobCount": 5, "sources": [], "titles": [], "domainHints": []},
            {"name": "Four", "key": "four", "jobCount": 4, "sources": [], "titles": [], "domainHints": []},
        ]
        selected, stats = discover.select_cohort(companies, min_jobs=5, limit=2)
        self.assertEqual([company["name"] for company in selected], ["Ten", "Five"])
        self.assertEqual(stats["withAtLeastFive"], 2)
        self.assertEqual(stats["withAtLeastTen"], 1)

    def test_build_candidates_never_edits_the_registry(self):
        before = discover.COMPANIES_FILE.read_bytes()
        selected = [{
            "name": "Acme", "jobCount": 12, "sources": ["remotive"],
            "titles": ["Engineer"], "domainHints": ["acme.com"],
        }]
        calls = []

        def fake_discover_many(inputs, known_boards=()):
            calls.append((inputs, sorted(known_boards)))
            return [{
                "name": "Acme", "status": "found", "ats": "greenhouse",
                "slug": "acme", "sourceBoardId": "greenhouse:acme",
                "boardName": "Acme", "boardUrl": "https://boards.greenhouse.io/acme",
                "boardJobCount": 4, "sampleBoardTitles": ["Engineer"],
                "discoveredVia": "slug-probe", "confidence": "verified",
                "reviewRequired": True,
                "evidence": {"probeAttempts": 2},
                "error": None, "warnings": [],
            }]

        candidates = discover.build_candidates(
            selected,
            known_boards=["greenhouse:globex"],
            checked_at="2026-12-14T00:00:00+00:00",
            discover_many=fake_discover_many,
        )

        self.assertEqual(calls[0][1], ["greenhouse:globex"])
        self.assertEqual(candidates[0]["priority"], "wave-1a")
        self.assertEqual(candidates[0]["aggregatorJobCount"], 12)
        self.assertEqual(candidates[0]["sourceBoardId"], "greenhouse:acme")
        self.assertEqual(discover.COMPANIES_FILE.read_bytes(), before)

    def test_discovery_artifact_validation(self):
        found = {
            "name": "Acme", "status": "found", "ats": "ashby", "slug": "acme",
            "sourceBoardId": "ashby:acme", "confidence": "verified",
            "discoveredVia": "careers-page", "boardJobCount": 3,
            "reviewRequired": True, "priority": "wave-1a",
            "aggregatorJobCount": 8,
            "evidence": {"probeAttempts": 1}, "error": None, "warnings": [],
        }
        missing = {
            "name": "Beta", "status": "no-board", "ats": None, "slug": None,
            "sourceBoardId": None, "confidence": "unverified",
            "discoveredVia": None, "boardJobCount": 0,
            "reviewRequired": True, "priority": "wave-1b",
            "aggregatorJobCount": 5,
            "evidence": {"probeAttempts": 0}, "error": None, "warnings": [],
        }

        payload = discover.build_discovery_artifact(
            [found, missing], Path("collection.json"), None,
            criteria={"minAggregatorJobs": 5},
            stats={"aggregatorOnlyCompanies": 2},
        )
        self.assertEqual(artifact.validate_discovery_artifact(payload), [])

        broken = json.loads(json.dumps(payload))
        broken["candidates"][0]["reviewRequired"] = False
        self.assertTrue(artifact.validate_discovery_artifact(broken))

        duplicate = json.loads(json.dumps(payload))
        duplicate["candidates"].append(dict(found, name="Acme Two"))
        self.assertTrue(artifact.validate_discovery_artifact(duplicate))

    def test_shadow_candidates_reject_non_found_and_unsupported_boards(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "candidates.json"

            path.write_text(json.dumps({
                "candidates": [
                    {"name": "Acme", "status": "found", "ats": "greenhouse", "slug": "acme", "confidence": "verified"},
                    {"name": "Beta", "status": "no-board", "ats": None, "slug": None},
                ],
            }), encoding="utf-8")
            rows = run.load_shadow_candidates(path)
            self.assertEqual(rows, [{"name": "Acme", "ats": "greenhouse", "slug": "acme"}])

            path.write_text(json.dumps({
                "candidates": [
                    {"name": "Acme", "status": "found", "ats": "workday", "slug": "acme"},
                ],
            }), encoding="utf-8")
            with self.assertRaises(ValueError):
                run.load_shadow_candidates(path)

            path.write_text(json.dumps({"candidates": []}), encoding="utf-8")
            with self.assertRaises(ValueError):
                run.load_shadow_candidates(path)

    def test_shadow_output_cannot_target_production_paths(self):
        with self.assertRaises(ValueError):
            run.shadow_output_path(artifact.DEFAULT_COLLECTION_PATH)
        with self.assertRaises(ValueError):
            run.shadow_output_path(Path("public/shadow.json"))
        with self.assertRaises(ValueError):
            run.shadow_output_path(Path("state/shadow.json"))

        resolved = run.shadow_output_path(artifact.DEFAULT_SHADOW_PATH)
        self.assertEqual(resolved.name, "shadow-artifact.json")

    def test_shadow_mode_refuses_registry_flags(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "candidates.json"
            path.write_text(json.dumps({"candidates": []}), encoding="utf-8")
            with mock.patch.object(run, "load_companies", side_effect=AssertionError("registry read")):
                code = run.main([
                    "--candidates", str(path), "--only", "companies",
                ])
            self.assertEqual(code, 2)

if __name__ == "__main__":
    unittest.main()
