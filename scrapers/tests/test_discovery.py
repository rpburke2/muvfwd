"""Offline tests for evidence-based employer discovery.

Run from the repository root:

    python -m unittest discover -s scrapers/tests -v
"""
from __future__ import annotations

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import ats_discovery
import discover
import sources


class LiveNetworkForbidden(BaseException):
    """Escapes production ``except Exception`` handlers so online tests fail loudly."""


_OFFLINE_GUARDS = []


def setUpModule():
    _OFFLINE_GUARDS.append(mock.patch.object(
        sources,
        "get",
        side_effect=LiveNetworkForbidden("Offline test attempted a live HTTP request."),
    ))
    _OFFLINE_GUARDS.append(mock.patch.object(
        sources,
        "get_json",
        side_effect=LiveNetworkForbidden("Offline test attempted a live HTTP request."),
    ))
    for guard in _OFFLINE_GUARDS:
        guard.start()


def tearDownModule():
    for guard in reversed(_OFFLINE_GUARDS):
        guard.stop()
    _OFFLINE_GUARDS.clear()


def probe_result(ats, slug, *, status="found", board_name=None, job_count=3,
                 titles=None, error=None, http_status=200):
    return {
        "ats": ats,
        "slug": slug,
        "url": ats_discovery.board_url(ats, slug),
        "status": status,
        "httpStatus": http_status,
        "boardName": board_name,
        "jobCount": job_count if status == "found" else 0,
        "sampleTitles": titles or (["Senior Engineer"] if status == "found" else []),
        "error": error,
    }


class NameTests(unittest.TestCase):
    def test_tokens_drop_legal_and_generic_words(self):
        self.assertEqual(
            ats_discovery.name_tokens("Rubrik Job Board"),
            ("rubrik",),
        )
        self.assertEqual(
            ats_discovery.name_tokens("Acme Technologies, Inc."),
            ("acme",),
        )
        self.assertEqual(ats_discovery.name_tokens(None), ())

    def test_compare_names_exact_and_contained(self):
        self.assertEqual(ats_discovery.compare_names("Ramp", "Ramp"), 1.0)
        self.assertGreaterEqual(
            ats_discovery.compare_names("Grafana", "Grafana Labs"),
            0.9,
        )
        self.assertLess(
            ats_discovery.compare_names("Mercury", "Mercury Systems"),
            1.0,
        )
        self.assertLess(
            ats_discovery.compare_names("Coinbase", "Stripe"),
            ats_discovery.NAME_MATCH_THRESHOLD,
        )

    def test_slug_hypotheses_are_bounded_and_deterministic(self):
        guesses = ats_discovery.slug_hypotheses("Grafana Labs")
        self.assertIn("grafanalabs", guesses)
        self.assertIn("grafana-labs", guesses)
        self.assertIn("grafana", guesses)
        self.assertEqual(len(guesses), len(set(guesses)))
        self.assertLessEqual(len(guesses), ats_discovery.MAX_HYPOTHESES)

        self.assertIn("customerio", ats_discovery.slug_hypotheses("Customer.io"))
        self.assertEqual(ats_discovery.slug_hypotheses(""), [])

    def test_registrable_host_keeps_company_domains_only(self):
        self.assertEqual(
            ats_discovery.registrable_host("https://www.mercury.com/careers"),
            "mercury.com",
        )
        self.assertEqual(
            ats_discovery.registrable_host("jobs.example.co.uk/apply"),
            "example.co.uk",
        )
        self.assertIsNone(
            ats_discovery.registrable_host("https://www.linkedin.com/company/x"),
        )
        self.assertIsNone(
            ats_discovery.registrable_host("https://boards.greenhouse.io/acme"),
        )

    def test_clean_board_title(self):
        self.assertEqual(ats_discovery.clean_board_title("Ramp Jobs"), "Ramp")
        self.assertEqual(
            ats_discovery.clean_board_title("Careers at Acme"),
            "Acme",
        )
        self.assertEqual(
            ats_discovery.clean_board_title("Acme | Greenhouse"),
            "Acme",
        )
        self.assertIsNone(ats_discovery.clean_board_title("   "))


class ReferenceDetectionTests(unittest.TestCase):
    def test_detects_each_supported_provider(self):
        cases = {
            "greenhouse": "https://boards.greenhouse.io/embed/job_board?for=acme",
            "lever": "https://jobs.lever.co/acme/1234",
            "ashby": "https://jobs.ashbyhq.com/acme/abc",
            "workable": "https://apply.workable.com/acme/j/ABC123/",
            "recruitee": "https://acme.recruitee.com/o/engineer",
            "smartrecruiters": "https://careers.smartrecruiters.com/Acme/123",
        }
        for ats, url in cases.items():
            with self.subTest(ats=ats):
                found = ats_discovery.detect_ats_references(f'<a href="{url}">Jobs</a>')
                self.assertTrue(found)
                self.assertEqual(found[0]["ats"], ats)
                self.assertEqual(found[0]["slug"], "acme")

    def test_ignores_provider_internals_and_reserved_segments(self):
        text = (
            "https://apply.workable.com/api/v1/widget/accounts/acme "
            "https://www.recruitee.com https://greenhouse.io/pricing"
        )
        self.assertEqual(ats_discovery.detect_ats_references(text), [])

    def test_redirect_url_counts_and_escaped_slashes_are_normalized(self):
        found = ats_discovery.detect_ats_references(
            "",
            "https://jobs.ashbyhq.com/acme",
        )
        self.assertEqual(found[0]["ats"], "ashby")
        escaped = ats_discovery.detect_ats_references(
            r'{"url":"https:\/\/jobs.lever.co\/acme"}',
        )
        self.assertEqual(escaped[0]["ats"], "lever")

    def test_order_follows_connector_priority(self):
        text = (
            "https://jobs.ashbyhq.com/acme "
            "https://apply.workable.com/acme "
            "https://boards.greenhouse.io/acme"
        )
        found = ats_discovery.detect_ats_references(text)
        self.assertEqual(
            [item["ats"] for item in found],
            ["workable", "greenhouse", "ashby"],
        )


class ProbeTests(unittest.TestCase):
    def test_greenhouse_probe_reads_self_reported_name(self):
        def fetch_json(url):
            if url.endswith("/jobs"):
                return {"jobs": [
                    {"title": "Backend Engineer"},
                    {"title": "Designer"},
                ]}
            return {"name": "Acme"}

        result = ats_discovery.probe_board(
            "greenhouse", "acme", fetch_json=fetch_json,
        )
        self.assertEqual(result["status"], "found")
        self.assertEqual(result["boardName"], "Acme")
        self.assertEqual(result["jobCount"], 2)
        self.assertEqual(result["sampleTitles"][0], "Backend Engineer")

    def test_workable_probe_reads_widget_payload(self):
        requested = []

        def fetch_json(url):
            requested.append(url)
            return {
                "name": "Hugging Face",
                "jobs": [{"title": "ML Engineer"}],
            }

        with mock.patch.object(ats_discovery, "WORKABLE_MIN_INTERVAL", 0):
            result = ats_discovery.probe_board(
                "workable", "huggingface", fetch_json=fetch_json,
            )
        self.assertEqual(result["boardName"], "Hugging Face")
        self.assertEqual(result["jobCount"], 1)
        self.assertIn("details=true", requested[0])

    def test_not_found_is_isolated_from_operational_errors(self):
        response = mock.Mock(status_code=404)
        not_found = sources.requests.HTTPError("404", response=response)

        def fetch_404(url):
            raise not_found

        result = ats_discovery.probe_board(
            "greenhouse", "missing", fetch_json=fetch_404,
        )
        self.assertEqual(result["status"], "not-found")
        self.assertIsNone(result["boardName"])

        def fetch_500(url):
            response = mock.Mock(status_code=500)
            raise sources.requests.HTTPError("500", response=response)

        result = ats_discovery.probe_board(
            "greenhouse", "broken", fetch_json=fetch_500,
        )
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["httpStatus"], 500)

    def test_ashby_probe_uses_page_title_as_board_name(self):
        result = ats_discovery.probe_board(
            "ashby", "ramp",
            fetch_json=lambda url: {"jobs": [{"title": "Engineer"}]},
            fetch_text=lambda url: "<html><title>Ramp Jobs</title></html>",
        )
        self.assertEqual(result["boardName"], "Ramp")
        self.assertEqual(result["jobCount"], 1)

    def test_unsupported_ats_is_an_error_not_a_crash(self):
        result = ats_discovery.probe_board("workday", "acme")
        self.assertEqual(result["status"], "error")
        self.assertIn("unsupported", result["error"])


class DiscoverCompanyTests(unittest.TestCase):
    def _probe(self, *, ats="greenhouse", slug="acme", board_name="Acme"):
        def probe(candidate_ats, candidate_slug):
            if candidate_ats == ats and candidate_slug == slug:
                return probe_result(
                    ats, slug, board_name=board_name,
                    job_count=4, titles=["Backend Engineer"],
                )
            return probe_result(candidate_ats, candidate_slug, status="not-found")

        return probe

    def test_exact_board_name_is_verified_without_careers_lookup(self):
        careers_called = []

        def careers(domain):
            careers_called.append(domain)
            return None

        record = ats_discovery.discover_company(
            "Acme Rocket", domain_hints=["acmerocket.com"],
            probe=self._probe(board_name="Acme Rocket"), careers_lookup=careers,
            checked_at="2026-12-14T00:00:00+00:00",
        )
        self.assertEqual(record["status"], "found")
        self.assertEqual(record["sourceBoardId"], "greenhouse:acme")
        self.assertEqual(record["confidence"], "verified")
        self.assertEqual(record["discoveredVia"], "slug-probe")
        self.assertEqual(careers_called, [])
        self.assertTrue(record["reviewRequired"])

    def test_single_word_names_still_ask_the_careers_page(self):
        careers_called = []

        def careers(domain):
            careers_called.append(domain)
            return None

        ats_discovery.discover_company(
            "Mercury", domain_hints=["mercury.com"],
            probe=self._probe(slug="mercury", board_name="Mercury"),
            careers_lookup=careers,
        )
        self.assertEqual(careers_called, ["mercury.com"])

    def test_single_word_exact_name_alone_is_only_probable(self):
        record = ats_discovery.discover_company(
            "Mercury",
            probe=self._probe(slug="mercury", board_name="Mercury"),
            careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["status"], "found")
        self.assertEqual(record["confidence"], "probable")
        self.assertEqual(record["evidence"]["titleOverlap"]["count"], 0)
        self.assertTrue(record["warnings"])

    def test_matching_titles_upgrade_a_single_word_name(self):
        record = ats_discovery.discover_company(
            "Mercury",
            aggregator_titles=["Senior Backend Engineer", "Product Designer"],
            probe=self._probe(slug="mercury", board_name="Mercury"),
            careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["confidence"], "verified")
        self.assertGreaterEqual(record["evidence"]["titleOverlap"]["count"], 1)
        self.assertEqual(record["evidence"]["titleOverlap"]["matches"][0]["score"], 1.0)

    def test_empty_board_is_recorded_but_not_reviewable(self):
        def probe(ats, slug):
            if ats == "workable" and slug == "ahead":
                return probe_result(
                    "workable", "ahead", board_name="ahead",
                    job_count=0, titles=[],
                )
            return probe_result(ats, slug, status="not-found")

        record = ats_discovery.discover_company(
            "AHEAD", probe=probe, careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["status"], "empty")
        self.assertEqual(record["sourceBoardId"], "workable:ahead")
        self.assertEqual(record["boardJobCount"], 0)
        self.assertEqual(record["confidence"], "probable")
        self.assertTrue(record["warnings"])

    def test_careers_reference_confirms_the_board(self):
        def probe(candidate_ats, candidate_slug):
            if candidate_ats == "ashby" and candidate_slug == "acme":
                return probe_result("ashby", "acme", board_name=None, job_count=7)
            if candidate_ats == "greenhouse" and candidate_slug == "acme":
                return probe_result("greenhouse", "acme", board_name="Unrelated")
            return probe_result(candidate_ats, candidate_slug, status="not-found")

        record = ats_discovery.discover_company(
            "Acme", domain_hints=["acme.com"], probe=probe,
            careers_lookup=lambda domain: {
                "ats": "ashby", "slug": "acme",
                "careersUrl": "https://acme.com/careers",
                "finalUrl": "https://acme.com/careers",
                "matched": "https://jobs.ashbyhq.com/acme",
            },
        )
        self.assertEqual(record["status"], "found")
        self.assertEqual(record["sourceBoardId"], "ashby:acme")
        self.assertEqual(record["discoveredVia"], "careers-page")
        self.assertEqual(record["confidence"], "verified")

    def test_name_mismatch_is_not_accepted(self):
        record = ats_discovery.discover_company(
            "Coinbase",
            probe=self._probe(slug="coinbase", board_name="Mercury Systems"),
            careers_lookup=lambda domain: None,
            domain_hints=[],
        )
        self.assertEqual(record["status"], "no-board")
        self.assertIsNone(record["sourceBoardId"])
        self.assertTrue(record["warnings"])

    def test_registry_boards_are_not_probed(self):
        probed = []

        def probe(ats, slug):
            probed.append(f"{ats}:{slug}")
            return probe_result(ats, slug, status="not-found")

        ats_discovery.discover_company(
            "Acme", probe=probe, known_boards={"greenhouse:acme"},
            careers_lookup=lambda domain: None,
        )
        self.assertNotIn("greenhouse:acme", probed)

    def test_operational_errors_are_preserved(self):
        def probe(ats, slug):
            return probe_result(
                ats, slug, status="error",
                error="upstream timeout", http_status=503,
            )

        record = ats_discovery.discover_company(
            "Acme", probe=probe, careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["status"], "error")
        self.assertEqual(record["error"]["type"], "ProbeError")
        self.assertTrue(record["evidence"]["errors"])

    def test_one_failed_provider_prevents_a_no_board_conclusion(self):
        class TooManyRequests(Exception):
            pass

        def probe(ats, slug):
            if ats == "workable":
                return probe_result(
                    ats, slug, status="error",
                    error="too many 429 error responses", http_status=429,
                )
            return probe_result(ats, slug, status="not-found")

        record = ats_discovery.discover_company(
            "Intermedia", probe=probe, careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["status"], "error")
        self.assertIn("429", record["error"]["message"])

    def test_anonymous_provider_hit_is_not_a_name_mismatch(self):
        def probe(ats, slug):
            if ats == "smartrecruiters":
                return probe_result(
                    ats, slug, board_name=None, job_count=0, titles=[],
                )
            return probe_result(ats, slug, status="not-found")

        record = ats_discovery.discover_company(
            "VGS", probe=probe, careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["status"], "no-board")
        self.assertEqual(len(record["evidence"]["anonymousHits"]), 1)
        joined = " ".join(record["warnings"])
        self.assertNotIn("different company name", joined)
        self.assertIn("could not be confirmed", joined)

    def test_an_exact_hit_stops_additional_slug_hypotheses(self):
        probed = []

        def probe(ats, slug):
            probed.append(f"{ats}:{slug}")
            if ats == "greenhouse" and slug == "acmerocket":
                return probe_result(
                    ats, slug, board_name="Acme Rocket", job_count=4,
                )
            return probe_result(ats, slug, status="not-found")

        record = ats_discovery.discover_company(
            "Acme Rocket", probe=probe, careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["sourceBoardId"], "greenhouse:acmerocket")
        for ats in ats_discovery.ATS_ORDER:
            self.assertIn(f"{ats}:acmerocket", probed)
        self.assertNotIn("greenhouse:acme-rocket", probed)

    def test_the_fullest_exact_board_wins_over_a_thin_copy(self):
        def probe(ats, slug):
            if ats == "smartrecruiters":
                return probe_result(
                    ats, slug, board_name="Acme", job_count=2,
                    titles=["Support Engineer"],
                )
            if ats == "greenhouse":
                return probe_result(
                    ats, slug, board_name="Acme", job_count=36,
                )
            return probe_result(ats, slug, status="not-found")

        record = ats_discovery.discover_company(
            "Acme", probe=probe, careers_lookup=lambda domain: None,
        )
        self.assertEqual(record["sourceBoardId"], "greenhouse:acme")
        self.assertEqual(record["boardJobCount"], 36)


class CohortTests(unittest.TestCase):
    def _companies(self):
        return [
            {"name": "Ten", "key": "ten", "jobCount": 10, "sources": ["a"], "titles": [], "domainHints": []},
            {"name": "Five", "key": "five", "jobCount": 5, "sources": ["a"], "titles": [], "domainHints": []},
            {"name": "Four", "key": "four", "jobCount": 4, "sources": ["a"], "titles": [], "domainHints": []},
        ]

    def test_minimum_and_priority_split(self):
        selected, stats = discover.select_cohort(self._companies(), min_jobs=5, limit=10)
        self.assertEqual([c["name"] for c in selected], ["Ten", "Five"])
        self.assertEqual(stats["withAtLeastFive"], 2)
        self.assertEqual(stats["withAtLeastTen"], 1)
        self.assertEqual(stats["selectedWithAtLeastTen"], 1)

    def test_priority_labels(self):
        self.assertEqual(discover.priority_for(10), "wave-1a")
        self.assertEqual(discover.priority_for(9), "wave-1b")

    def test_domain_hints_rank_company_domains(self):
        jobs = [
            {"description": "Apply at https://www.acme.com/careers or https://acme.com/jobs"},
            {"description": "See https://jobs.lever.co/acme and https://acme.com/about"},
        ]
        hints = discover.domain_hints(jobs)
        self.assertEqual(hints[0], "acme.com")
        self.assertNotIn("lever.co", hints)


if __name__ == "__main__":
    unittest.main()
