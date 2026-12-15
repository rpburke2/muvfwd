"""Evidence-based discovery of employer boards and ATS identities.

Discovery starts from company names that already appear in the aggregator feeds
and turns them into reviewable candidate records. It never edits
``companies.json`` and never marks a company active. Two independent kinds of
evidence are collected:

1. **Careers page reference** - the company's own careers page links to an ATS
   board. This is the strongest signal because the employer published the link.
2. **Board probe** - a slug hypothesis answers and reports the name the board
   uses for itself. This supports, but does not replace, a careers-page link.

A slug is only ever a hypothesis. When a probe answers with a different company
name, the candidate is recorded as a name mismatch instead of being silently
accepted. Recorded identifiers are the ones the provider itself returned.
"""
from __future__ import annotations

import difflib
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Iterable, Sequence
from urllib.parse import urlsplit

import sources

# Founder priority: verify the newer connectors first so activation can follow
# the same order without re-probing later.
ATS_ORDER = (
    "workable",
    "recruitee",
    "smartrecruiters",
    "greenhouse",
    "lever",
    "ashby",
)

MAX_HYPOTHESES = 4
MAX_WORKERS = 6
MAX_TITLES = 300
PAGE_READ_LIMIT = 512 * 1024

# Workable's widget endpoint answers 429 after a short burst. Probes are paced
# per provider so discovery behaves like a polite client instead of a scanner;
# repeated throttling widens the pause for the rest of the run.
WORKABLE_MIN_INTERVAL = 1.5
_RATE_LIMIT_PAUSE_SECONDS = 6.0
_MAX_EXTRA_PAUSE = 10.0
_pace_lock = threading.Lock()
_pace_state: dict[str, float] = {}
_provider_extra_pause: dict[str, float] = {}

# A board name this close to the company name is treated as the same employer.
NAME_MATCH_THRESHOLD = 0.6
NAME_EXACT_THRESHOLD = 0.99

# Legal, structural, and generic words that do not identify an employer on their
# own. They are stripped from both sides of a name comparison.
_DESCRIPTORS = frozenset({
    "inc", "llc", "ltd", "limited", "corp", "corporation", "co", "gmbh", "plc",
    "ag", "sa", "bv", "oy", "ab", "pte", "pvt", "spa", "srl", "kk",
    "technologies", "technology", "tech", "labs", "lab", "systems", "system",
    "software", "group", "holdings", "holding", "international", "global",
    "job", "jobs", "board", "career", "careers", "hiring", "the", "company",
})

_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,62}$")
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)

# Path segments and hostnames that are part of the provider's own site rather
# than a company board token.
_RESERVED_SLUGS = frozenset({
    "api", "app", "apply", "www", "careers", "career", "jobs", "job", "embed",
    "widget", "oauth", "login", "signup", "static", "assets", "images", "cdn",
    "help", "support", "docs", "blog", "about", "v1", "en", "j",
})

# Hosts that are never a company's own website.
_NON_COMPANY_HOSTS = frozenset({
    "linkedin.com", "twitter.com", "x.com", "facebook.com", "instagram.com",
    "youtube.com", "medium.com", "github.com", "glassdoor.com", "indeed.com",
    "crunchbase.com", "wellfound.com", "angel.co", "ycombinator.com",
    "google.com", "apple.com", "amazon.com", "microsoft.com", "wikipedia.org",
    "weworkremotely.com", "remoteok.com", "remoteok.io", "jobicy.com",
    "himalayas.app", "remotive.com", "adzuna.com", "usajobs.gov",
    "greenhouse.io", "lever.co", "ashbyhq.com", "workable.com",
    "recruitee.com", "smartrecruiters.com", "breezy.hr", "bamboohr.com",
    "workday.com", "myworkdayjobs.com", "personio.com", "teamtailor.com",
    "bit.ly", "t.co", "lnkd.in", "shorturl.at",
})

# (provider, compiled pattern, slug group). Slugs are captured from links the
# employer published, never invented here.
_ATS_PATTERNS: tuple[tuple[str, re.Pattern], ...] = (
    ("greenhouse", re.compile(
        r"(?:boards|job-boards)\.greenhouse\.io/(?:embed/job_board\?for=)?"
        r"([a-z0-9][a-z0-9_-]{1,62})", re.I)),
    ("greenhouse", re.compile(
        r"boards-api\.greenhouse\.io/v1/boards/([a-z0-9][a-z0-9_-]{1,62})", re.I)),
    ("lever", re.compile(
        r"jobs\.lever\.co/([a-z0-9][a-z0-9_-]{1,62})", re.I)),
    ("ashby", re.compile(
        r"jobs\.ashbyhq\.com/([a-z0-9][a-z0-9_-]{1,62})", re.I)),
    ("workable", re.compile(
        r"apply\.workable\.com/([a-z0-9][a-z0-9_-]{1,62})", re.I)),
    ("workable", re.compile(
        r"(?:https?://)?([a-z0-9][a-z0-9_-]{1,62})\.workable\.com", re.I)),
    ("recruitee", re.compile(
        r"(?:https?://)?([a-z0-9][a-z0-9_-]{1,62})\.recruitee\.com", re.I)),
    ("smartrecruiters", re.compile(
        r"(?:careers|jobs)\.smartrecruiters\.com/([a-z0-9][a-z0-9_-]{1,62})", re.I)),
    ("smartrecruiters", re.compile(
        r"api\.smartrecruiters\.com/v1/companies/([a-z0-9][a-z0-9_-]{1,62})", re.I)),
)

_ATS_HOSTS = frozenset({
    "greenhouse.io", "lever.co", "ashbyhq.com", "workable.com",
    "recruitee.com", "smartrecruiters.com",
})


# ---------- pure name helpers ----------

def name_tokens(value: str | None) -> tuple[str, ...]:
    """Identifying words of a company name, without legal/generic noise."""
    if not value:
        return ()
    words = re.sub(r"[^a-z0-9]+", " ", str(value).lower()).split()
    words = [word for word in words if word not in _DESCRIPTORS]
    return tuple(words)


def compact_name(value: str | None) -> str:
    return "".join(name_tokens(value))


def _raw_tokens(value: str | None) -> tuple[str, ...]:
    if not value:
        return ()
    return tuple(re.sub(r"[^a-z0-9]+", " ", str(value).lower()).split())


def compare_names(candidate: str, board_name: str | None) -> float:
    """Score how likely ``board_name`` is the same employer as ``candidate``.

    1.0 means the names are identical once legal suffixes are ignored. Two names
    whose identifying words match but whose raw wording differs - for example
    "Mercury" and "Mercury Systems" - score 0.9, not 1.0, so a reviewer still
    confirms the board. The score is evidence, never an automatic decision.
    """
    left = name_tokens(candidate)
    right = name_tokens(board_name)
    if not left or not right:
        return 0.0

    left_set, right_set = set(left), set(right)
    if left_set == right_set:
        exact = set(_raw_tokens(candidate)) == set(_raw_tokens(board_name))
        return 1.0 if exact else 0.9

    shared = left_set & right_set
    if shared and (left_set <= right_set or right_set <= left_set):
        # One name fully contains the other, e.g. "Grafana" / "Grafana Labs".
        return 0.85

    jaccard = len(shared) / len(left_set | right_set)
    fuzzy = difflib.SequenceMatcher(
        None, compact_name(candidate), compact_name(board_name),
    ).ratio()
    return round(max(jaccard, fuzzy * 0.85), 3)


_TITLE_NOISE = frozenset({
    "senior", "sr", "staff", "lead", "principal", "junior", "jr", "remote",
    "hybrid", "onsite", "full", "part", "time", "contract", "the", "and",
    "of", "a", "an", "for", "at", "in", "to", "ii", "iii", "iv",
})


def title_tokens(title: str | None) -> tuple[str, ...]:
    if not title:
        return ()
    words = re.sub(r"[^a-z0-9+#]+", " ", str(title).lower()).split()
    return tuple(word for word in words if word not in _TITLE_NOISE)


def title_similarity(left: str, right: str) -> float:
    """Token overlap between two job titles, tolerant of level/location words."""
    a, b = set(title_tokens(left)), set(title_tokens(right))
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if a <= b or b <= a:
        return 0.9
    return round(len(a & b) / len(a | b), 3)


def title_overlap(
    aggregator_titles: Sequence[str],
    board_titles: Sequence[str],
    *,
    limit: int = 3,
    threshold: float = 0.8,
) -> dict:
    """Show that the aggregator postings and the board advertise the same roles.

    This is independent evidence that the board belongs to the company seen in
    the feed, even when the board name is generic.
    """
    matches: list[dict] = []
    for aggregator in aggregator_titles:
        best_title = None
        best_score = 0.0
        for board_title in board_titles:
            score = title_similarity(aggregator, board_title)
            if score > best_score:
                best_title, best_score = board_title, score
        if best_title is not None and best_score >= threshold:
            matches.append({
                "aggregator": aggregator,
                "board": best_title,
                "score": best_score,
            })
            if len(matches) >= limit:
                break
    return {"count": len(matches), "matches": matches}


def slug_hypotheses(name: str) -> list[str]:
    """Bounded, deterministic slug guesses. Each one is only a hypothesis."""
    words = re.sub(r"[^A-Za-z0-9]+", " ", str(name or "")).split()
    if not words:
        return []

    identifying = [word for word in words if word.lower() not in _DESCRIPTORS]
    if not identifying:
        identifying = words

    def build(parts: Sequence[str], separator: str) -> str:
        return separator.join(part.lower() for part in parts)

    guesses = [
        build(identifying, ""),
        build(identifying, "-"),
        build(words, ""),
        build(words, "-"),
    ]
    if len(identifying) > 1:
        guesses.append(identifying[0].lower())
        guesses.append(build(identifying[:2], ""))
        guesses.append(build(identifying[:2], "-"))

    ordered: list[str] = []
    for guess in guesses:
        if _SLUG_RE.match(guess) and guess not in ordered:
            ordered.append(guess)
    return ordered[:MAX_HYPOTHESES]


def registrable_host(value: str) -> str | None:
    """Reduce a URL or host to ``example.com`` and drop non-company hosts."""
    if not value:
        return None
    text = value.strip()
    if "://" not in text:
        text = "https://" + text
    try:
        host = (urlsplit(text).hostname or "").lower().strip(".")
    except ValueError:
        return None
    if not host or "." not in host:
        return None
    parts = host.split(".")
    if len(parts) > 2:
        # Keep common two-label public suffixes together (example.co.uk).
        if parts[-2] in {"co", "com", "org", "net", "ac", "gov"} and len(parts[-1]) == 2:
            host = ".".join(parts[-3:])
        else:
            host = ".".join(parts[-2:])
    if host in _NON_COMPANY_HOSTS:
        return None
    return host


def clean_board_title(title: str | None) -> str | None:
    """Turn a careers page title into the employer name it advertises."""
    if not title:
        return None
    text = re.sub(r"\s+", " ", title).strip()
    if not text:
        return None
    # Drop a trailing site/brand suffix such as "| Greenhouse" or "- Lever".
    text = re.split(r"\s+[|\u2013\u2014]\s+", text)[0].strip()
    text = re.sub(r"(?i)\s+(jobs?|careers?|job board|open roles|openings)$", "", text)
    text = re.sub(r"(?i)^(careers?|jobs?|job board)\s+(at|@)\s+", "", text)
    text = re.sub(r"(?i)^(welcome to|join)\s+", "", text)
    text = re.sub(r"(?i)\s+careers?$", "", text)
    return text.strip() or None


def detect_ats_references(
    text: str | None,
    base_url: str | None = None,
) -> list[dict]:
    """Find ATS board links in a page or redirect URL.

    Returns one entry per ``ats:slug`` in Founder priority order, with the first
    matching pattern recorded as evidence.
    """
    if not text and not base_url:
        return []

    haystack = (text or "").replace("\\/", "/")
    found: dict[str, dict] = {}

    sources_to_scan = [haystack]
    if base_url:
        # A careers link may redirect straight to the provider, so the final
        # URL is scanned even though it is not a company domain.
        sources_to_scan.append(base_url)

    for ats, pattern in _ATS_PATTERNS:
        for candidate_text in sources_to_scan:
            match = pattern.search(candidate_text or "")
            if not match:
                continue
            slug = match.group(1).strip().lower()
            if not _SLUG_RE.match(slug) or slug in _RESERVED_SLUGS:
                continue
            key = f"{ats}:{slug}"
            if key in found:
                break
            found[key] = {
                "ats": ats,
                "slug": slug,
                "matched": match.group(0)[:200],
            }
            break

    order = {ats: index for index, ats in enumerate(ATS_ORDER)}
    return sorted(found.values(), key=lambda item: order.get(item["ats"], 99))


# ---------- page helpers ----------

def _read_text(url: str, limit: int = PAGE_READ_LIMIT) -> str:
    response = sources.get(url, stream=True)
    chunks: list[bytes] = []
    size = 0
    for chunk in response.iter_content(chunk_size=65536):
        if not chunk:
            continue
        chunks.append(chunk)
        size += len(chunk)
        if size >= limit:
            break
    raw = b"".join(chunks)[:limit]
    encoding = response.encoding or "utf-8"
    try:
        return raw.decode(encoding, errors="replace")
    except LookupError:
        return raw.decode("utf-8", errors="replace")


def page_title(html_text: str | None) -> str | None:
    if not html_text:
        return None
    match = _TITLE_RE.search(html_text)
    if not match:
        return None
    title = re.sub(r"\s+", " ", match.group(1)).strip()
    return clean_board_title(title)


def _is_not_found(error: BaseException) -> bool:
    response = getattr(error, "response", None)
    return getattr(response, "status_code", None) == 404


def _probe_error(ats: str, slug: str, error: BaseException) -> dict:
    return {
        "ats": ats,
        "slug": slug,
        "url": board_url(ats, slug),
        "status": "error",
        "httpStatus": getattr(getattr(error, "response", None), "status_code", None),
        "boardName": None,
        "jobCount": 0,
        "sampleTitles": [],
        "error": sources.short_error(error),
    }


def board_url(ats: str, slug: str) -> str:
    return {
        "greenhouse": f"https://boards.greenhouse.io/{slug}",
        "lever": f"https://jobs.lever.co/{slug}",
        "ashby": f"https://jobs.ashbyhq.com/{slug}",
        "workable": f"https://apply.workable.com/{slug}",
        "recruitee": f"https://{slug}.recruitee.com",
        "smartrecruiters": f"https://careers.smartrecruiters.com/{slug}",
    }.get(ats, "")


def _job_titles(
    records: Iterable,
    key: str = "title",
    limit: int = MAX_TITLES,
) -> list[str]:
    titles: list[str] = []
    for record in records:
        if not isinstance(record, dict):
            continue
        title = str(record.get(key) or "").strip()
        if title:
            titles.append(title[:160])
        if len(titles) >= limit:
            break
    return titles


def _found(
    ats: str,
    slug: str,
    *,
    board_name: str | None,
    job_count: int,
    titles: Sequence[str],
) -> dict:
    return {
        "ats": ats,
        "slug": slug,
        "url": board_url(ats, slug),
        "status": "found",
        "httpStatus": 200,
        "boardName": board_name,
        "jobCount": int(job_count),
        "sampleTitles": list(titles)[:5],
        "titles": list(titles)[:MAX_TITLES],
        "error": None,
    }


def _not_found(ats: str, slug: str) -> dict:
    return {
        "ats": ats,
        "slug": slug,
        "url": board_url(ats, slug),
        "status": "not-found",
        "httpStatus": 404,
        "boardName": None,
        "jobCount": 0,
        "sampleTitles": [],
        "error": None,
    }


def _pace(provider: str, base_interval: float) -> None:
    """Space out requests to a provider that rate-limits bursts."""
    interval = base_interval + _provider_extra_pause.get(provider, 0.0)
    with _pace_lock:
        now = time.monotonic()
        wait = interval - (now - _pace_state.get(provider, 0.0))
        if wait > 0:
            time.sleep(wait)
        _pace_state[provider] = time.monotonic()


def _back_off(provider: str) -> None:
    """Widen the provider's pause after a throttle, capped for a finite run."""
    with _pace_lock:
        current = _provider_extra_pause.get(provider, 0.0)
        _provider_extra_pause[provider] = min(
            _MAX_EXTRA_PAUSE,
            current * 2 if current else 0.5,
        )


def _is_rate_limited(error: BaseException) -> bool:
    response = getattr(error, "response", None)
    if getattr(response, "status_code", None) == 429:
        return True
    return "429" in str(error)


def _workable_json(slug: str, fetch_json: Callable[[str], object]) -> object:
    url = (
        f"https://apply.workable.com/api/v1/widget/accounts/{slug}?details=true"
    )
    _pace("workable", WORKABLE_MIN_INTERVAL)
    try:
        return fetch_json(url)
    except Exception as error:  # noqa: BLE001 - one polite retry, then report
        if not _is_rate_limited(error):
            raise
        _back_off("workable")
        time.sleep(_RATE_LIMIT_PAUSE_SECONDS)
        _pace("workable", WORKABLE_MIN_INTERVAL)
        return fetch_json(url)


# ---------- provider probes ----------

def probe_board(
    ats: str,
    slug: str,
    *,
    fetch_json: Callable[[str], object] | None = None,
    fetch_text: Callable[[str], str] | None = None,
) -> dict:
    """Ask one provider whether a board exists and what it calls itself."""
    fetch_json = fetch_json or sources.get_json
    fetch_text = fetch_text or _read_text

    if ats not in ATS_ORDER:
        return {
            "ats": ats, "slug": slug, "url": board_url(ats, slug),
            "status": "error", "httpStatus": None, "boardName": None,
            "jobCount": 0, "sampleTitles": [],
            "error": f"unsupported ATS: {ats}",
        }

    try:
        if ats == "greenhouse":
            meta = fetch_json(
                f"https://boards-api.greenhouse.io/v1/boards/{slug}",
            )
            payload = fetch_json(
                f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs",
            )
            records = payload.get("jobs") if isinstance(payload, dict) else None
            records = records if isinstance(records, list) else []
            board_name = meta.get("name") if isinstance(meta, dict) else None
            return _found(
                ats, slug, board_name=board_name, job_count=len(records),
                titles=_job_titles(records),
            )

        if ats == "workable":
            payload = _workable_json(slug, fetch_json)
            if not isinstance(payload, dict):
                raise ValueError("Workable returned an unexpected payload.")
            records = payload.get("jobs") if isinstance(payload.get("jobs"), list) else []
            name = payload.get("name")
            return _found(
                ats, slug,
                board_name=name if isinstance(name, str) else None,
                job_count=len(records), titles=_job_titles(records),
            )

        if ats == "recruitee":
            payload = fetch_json(f"https://{slug}.recruitee.com/api/offers/")
            if not isinstance(payload, dict):
                raise ValueError("Recruitee returned an unexpected payload.")
            records = payload.get("offers") if isinstance(payload.get("offers"), list) else []
            name = payload.get("company_name")
            return _found(
                ats, slug,
                board_name=name if isinstance(name, str) else None,
                job_count=len(records), titles=_job_titles(records),
            )

        if ats == "smartrecruiters":
            payload = fetch_json(
                f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=5",
            )
            if not isinstance(payload, dict):
                raise ValueError("SmartRecruiters returned an unexpected payload.")
            records = payload.get("content") if isinstance(payload.get("content"), list) else []
            total = payload.get("totalFound")
            company = records[0].get("company") if records and isinstance(records[0], dict) else None
            name = company.get("name") if isinstance(company, dict) else None
            return _found(
                ats, slug,
                board_name=name if isinstance(name, str) else None,
                job_count=total if isinstance(total, int) else len(records),
                titles=_job_titles(records),
            )

        if ats == "ashby":
            payload = fetch_json(
                f"https://api.ashbyhq.com/posting-api/job-board/{slug}",
            )
            if not isinstance(payload, dict):
                raise ValueError("Ashby returned an unexpected payload.")
            records = payload.get("jobs") if isinstance(payload.get("jobs"), list) else []
            title = page_title(fetch_text(f"https://jobs.ashbyhq.com/{slug}"))
            return _found(
                ats, slug, board_name=title, job_count=len(records),
                titles=_job_titles(records),
            )

        if ats == "lever":
            payload = fetch_json(
                f"https://api.lever.co/v0/postings/{slug}?mode=json",
            )
            if not isinstance(payload, list):
                raise ValueError("Lever returned an unexpected payload.")
            title = page_title(fetch_text(f"https://jobs.lever.co/{slug}"))
            return _found(
                ats, slug, board_name=title, job_count=len(payload),
                titles=_job_titles(payload, key="text"),
            )

    except Exception as error:  # noqa: BLE001 - probes record their failure
        if _is_not_found(error):
            return _not_found(ats, slug)
        return _probe_error(ats, slug, error)

    return _probe_error(ats, slug, ValueError(f"no probe for {ats}"))


# ---------- careers page discovery ----------

def careers_urls(domain: str) -> list[str]:
    return [
        f"https://{domain}/careers",
        f"https://{domain}/jobs",
        f"https://{domain}/about/careers",
        f"https://careers.{domain}/",
    ]


def find_careers_board(
    domain: str,
    *,
    fetch_page: Callable[[str], tuple[str, str]] | None = None,
    max_pages: int = 3,
) -> dict | None:
    """Fetch a company's careers pages and return the first ATS board linked.

    ``fetch_page`` returns ``(final_url, text)``. A redirect straight to an ATS
    domain counts as a published reference as well.
    """
    fetch_page = fetch_page or _fetch_page
    errors: list[str] = []

    for url in careers_urls(domain)[:max_pages]:
        try:
            final_url, text = fetch_page(url)
        except Exception as error:  # noqa: BLE001 - a missing page is expected
            errors.append(f"{url}: {sources.short_error(error)}")
            continue

        references = detect_ats_references(text, final_url)
        if references:
            reference = dict(references[0])
            reference["careersUrl"] = url
            reference["finalUrl"] = final_url
            return reference

    if errors:
        return {"error": errors[0], "careersUrl": None, "finalUrl": None}
    return None


def _fetch_page(url: str) -> tuple[str, str]:
    return url, _read_text(url)


# ---------- per-company discovery ----------

def _best_hit(hits: Sequence[dict]) -> dict | None:
    if not hits:
        return None
    return max(
        hits,
        key=lambda hit: (hit.get("nameScore") or 0.0, hit.get("jobCount") or 0),
    )


def discover_company(
    name: str,
    *,
    domain_hints: Sequence[str] = (),
    aggregator_titles: Sequence[str] = (),
    known_boards: Iterable[str] = (),
    probe: Callable[[str, str], dict] | None = None,
    careers_lookup: Callable[[str], dict | None] | None = None,
    checked_at: str | None = None,
) -> dict:
    """Resolve one company name into a candidate record with evidence.

    No network call happens for a board that is already in the production
    registry. All failures are returned, not swallowed.
    """
    probe = probe or probe_board
    careers_lookup = careers_lookup or find_careers_board
    known = {item.lower() for item in known_boards}
    hypotheses = slug_hypotheses(name)

    attempts: list[dict] = []
    hits: list[dict] = []
    errors: list[dict] = []
    not_found = 0

    # The most plausible slug is searched across every provider before the next
    # hypothesis, and probing stops as soon as a provider reports an exact name
    # with published jobs. That keeps request volume (and rate limiting) low
    # without changing which board is accepted.
    for slug in hypotheses:
        exact_hit = False
        for ats in ATS_ORDER:
            if f"{ats}:{slug}" in known:
                continue
            result = dict(probe(ats, slug))
            attempts.append(result)
            if result.get("status") == "found":
                result["nameScore"] = compare_names(name, result.get("boardName"))
                hits.append(result)
                if (
                    result["nameScore"] >= NAME_EXACT_THRESHOLD
                    and (result.get("jobCount") or 0) > 0
                ):
                    exact_hit = True
            elif result.get("status") == "error":
                errors.append(result)
            else:
                not_found += 1
        if exact_hit:
            break

    best = _best_hit(hits)
    careers: dict | None = None

    # A careers-page reference is independent evidence; use it when the board
    # probe is inconclusive, or when it can confirm an inexact name match. A
    # single-word company name ("Mercury") is generic enough that a matching
    # board name alone is not conclusive, so ask the careers page too.
    needs_careers = (
        best is None
        or (best.get("nameScore") or 0) < NAME_EXACT_THRESHOLD
        or len(name_tokens(name)) == 1
    )
    if needs_careers:
        for domain in list(domain_hints)[:2]:
            reference = careers_lookup(domain)
            if not reference:
                continue
            if reference.get("error"):
                continue
            careers = reference
            break

    chosen: dict | None = None
    discovered_via = "slug-probe"
    confidence = "unverified"

    if careers and careers.get("ats") and careers.get("slug"):
        board_key = f"{careers['ats']}:{careers['slug']}"
        matching = next(
            (hit for hit in hits if f"{hit['ats']}:{hit['slug']}" == board_key),
            None,
        )
        if matching is None and board_key not in known:
            matching = dict(probe(careers["ats"], careers["slug"]))
            attempts.append(matching)
            if matching.get("status") == "found":
                matching["nameScore"] = compare_names(name, matching.get("boardName"))
                hits.append(matching)
            elif matching.get("status") == "error":
                errors.append(matching)
        if matching and matching.get("status") == "found" and matching.get("jobCount", 0) > 0:
            chosen = matching
            discovered_via = "careers-page"
        elif matching and matching.get("status") == "found":
            chosen = matching
            discovered_via = "careers-page"
        best = _best_hit(hits)

    if chosen is None and best is not None and (best.get("nameScore") or 0) >= NAME_MATCH_THRESHOLD:
        chosen = best
        discovered_via = "slug-probe"

    overlap = {"count": 0, "matches": []}
    if chosen is not None:
        overlap = title_overlap(
            aggregator_titles,
            chosen.get("titles") or chosen.get("sampleTitles", []),
        )

    warnings: list[str] = []

    if chosen is not None:
        board_jobs = int(chosen.get("jobCount") or 0)
        if board_jobs == 0:
            status = "empty"
            confidence = "probable"
            warnings.append(
                "The provider recognised this board token but returned no "
                "published jobs; it cannot be evaluated until it has listings."
            )
            if (chosen.get("boardName") or "").strip().lower() == str(
                chosen.get("slug") or "",
            ).lower():
                warnings.append(
                    "The provider returned the board token as its company name; "
                    "treat this as an unconfigured or unverified account."
                )
        else:
            status = "found"
            name_score = chosen.get("nameScore") or 0.0
            exact = name_score >= NAME_EXACT_THRESHOLD
            # A single-word name such as "Mercury" is shared by several
            # employers, so an exact board name alone is only probable. Two or
            # more identifying words, a published careers link, or overlapping
            # job titles gives a reviewer enough to treat it as verified.
            distinctive = len(set(name_tokens(name))) >= 2
            if discovered_via == "careers-page":
                confidence = "verified"
            elif exact and (distinctive or overlap["count"] >= 1):
                confidence = "verified"
            else:
                confidence = "probable"
                warnings.append(
                    "Board identity is probable rather than confirmed: review "
                    "the board name and titles before approval."
                )
    else:
        status = "no-board"
        confidence = "unverified"
        # A provider that failed is not evidence that no board exists. Report
        # the operational error so the company is retried instead of being
        # silently written off as having no public board.
        if errors:
            status = "error"
    if chosen is not None and (chosen.get("nameScore") or 0) < NAME_MATCH_THRESHOLD:
        warnings.append(
            "Board name does not match the company name; review evidence before "
            "approval."
        )
    named_hits = [hit for hit in hits if (hit.get("boardName") or "").strip()]
    anonymous_hits = [hit for hit in hits if not (hit.get("boardName") or "").strip()]
    mismatch_hits = [
        hit for hit in named_hits
        if (hit.get("nameScore") or 0) < NAME_MATCH_THRESHOLD
    ]
    if mismatch_hits:
        warnings.append(
            f"{len(mismatch_hits)} board probe(s) answered with a different "
            "company name and were not accepted."
        )
    if anonymous_hits and chosen is None:
        warnings.append(
            f"{len(anonymous_hits)} provider(s) accepted a board token but "
            "published no company name or jobs, so the identity could not be "
            "confirmed."
        )

    record = {
        "name": name,
        "status": status,
        "ats": chosen.get("ats") if chosen else None,
        "slug": chosen.get("slug") if chosen else None,
        "sourceBoardId": (
            f"{chosen['ats']}:{chosen['slug']}" if chosen else None
        ),
        "boardName": chosen.get("boardName") if chosen else None,
        "boardUrl": chosen.get("url") if chosen else None,
        "boardJobCount": chosen.get("jobCount") if chosen else 0,
        "sampleBoardTitles": chosen.get("sampleTitles", []) if chosen else [],
        "discoveredVia": discovered_via if chosen else None,
        "confidence": confidence if chosen else "unverified",
        "reviewRequired": True,
        "evidence": {
            "checkedAt": checked_at,
            "careersPage": careers if careers and not careers.get("error") else None,
            "nameScore": chosen.get("nameScore") if chosen else None,
            "aggregatorTitleCount": len(aggregator_titles),
            "titleOverlap": overlap,
            "probeAttempts": len(attempts),
            "probesNotFound": not_found,
            "anonymousHits": [
                {
                    "sourceBoardId": f"{hit['ats']}:{hit['slug']}",
                    "jobCount": hit.get("jobCount"),
                }
                for hit in anonymous_hits
            ],
            "hits": [
                {
                    "sourceBoardId": f"{hit['ats']}:{hit['slug']}",
                    "boardName": hit.get("boardName"),
                    "jobCount": hit.get("jobCount"),
                    "nameScore": hit.get("nameScore"),
                }
                for hit in hits
            ],
            "errors": [
                {
                    "sourceBoardId": f"{error['ats']}:{error['slug']}",
                    "message": error.get("error"),
                }
                for error in errors
            ],
        },
        "error": None,
        "warnings": warnings,
    }

    if status == "error":
        record["error"] = {
            "scope": "discovery",
            "type": "ProbeError",
            "message": (
                f"Discovery was incomplete: {errors[0].get('error')}"
                if errors
                else "Every board probe failed."
            ),
        }
    return record


def discover_many(
    companies: Sequence[dict],
    *,
    known_boards: Iterable[str] = (),
    max_workers: int = MAX_WORKERS,
) -> list[dict]:
    """Resolve companies concurrently, preserving input order."""
    known = frozenset(known_boards)

    def resolve(company: dict) -> dict:
        return discover_company(
            company["name"],
            domain_hints=company.get("domainHints", ()),
            aggregator_titles=company.get("allTitles", ()),
            known_boards=known,
            checked_at=company.get("checkedAt"),
        )

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return list(pool.map(resolve, companies))
