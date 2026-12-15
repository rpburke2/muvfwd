"""Where jobs come from for the standalone MuvFwd collector.

Every fetcher returns a list of normalized job dictionaries (see ``make_job``)
and performs no relevance filtering or deduplication. The TypeScript ingestion
pipeline remains the authority for validation, identity, lifecycle, relevance,
and publishing.

1. Job boards and aggregators list jobs from many companies.
2. Company boards (Greenhouse, Lever, Ashby, Workable, Recruitee and
   SmartRecruiters) publish a company's open jobs as public JSON. These see a
   company's WHOLE board, so a job that disappears from one really was closed.

Each fetcher is isolated: if one breaks, the collector records the failure and
carries on with the rest. A fetcher that returns some jobs while a sub-feed
fails raises ``PartialSourceError`` so the failure is not lost.
"""
from __future__ import annotations

import email.utils
import html
import os
import re
import threading
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

HEADERS = {"User-Agent": "MuvFwdJobBot/1.0 (+https://muvfwd.vercel.app)"}
TIMEOUT = 20

_local = threading.local()


def _http_session():
    """Return a per-thread session; requests.Session is not thread-safe."""
    session = getattr(_local, "session", None)
    if session is None:
        session = requests.Session()
        session.headers.update(HEADERS)
        # Retry rate limits and server errors, but not connection failures (a
        # missing company subdomain should fail fast while we guess which
        # hiring platform a company uses).
        session.mount("https://", HTTPAdapter(pool_maxsize=32, max_retries=Retry(
            total=3, connect=0, read=1, status=2, backoff_factor=1.5,
            status_forcelist=(429, 500, 502, 503, 504), respect_retry_after_header=True)))
        _local.session = session
    return session


class PartialSourceError(RuntimeError):
    """A source returned usable jobs but at least one feed or sub-request failed."""

    def __init__(self, message, jobs, errors=None, *, source=None, slug=None):
        super().__init__(message)
        self.jobs = list(jobs)
        self.errors = list(errors or [message])
        self.source = source
        self.slug = slug


class CompanyResolutionError(RuntimeError):
    """Every candidate board probe failed for a reason other than "not found"."""

    def __init__(self, name, failures):
        self.failures = list(failures)
        detail = "; ".join(self.failures[:3])
        super().__init__(f"could not resolve {name}: {detail}")


_SECRET_QUERY = re.compile(
    r"(?i)([?&](?:app_id|app_key|api_key|apikey|access_token|token|key|secret)=)[^&\s]+"
)
_SECRET_HEADER = re.compile(
    r"(?i)\b(authorization(?:-key)?|api[_-]?key|apikey)\s*[:=]\s*"
    r"(?:bearer\s+)?[^\s,;]+"
)
_SECRET_JSON = re.compile(
    r"(?i)(\"?(?:app_id|app_key|api_key|apikey|access_token|token|key|secret)\"?\s*"
    r"[:=]\s*\"?)[^\",\s}]+"
)
_URL_USERINFO = re.compile(r"//[^/@\s]+@")


def short_error(error, limit=300):
    """One-line, bounded error text for the artifact, with credentials redacted."""
    text = " ".join(str(error).split())
    text = _SECRET_QUERY.sub(r"\1[redacted]", text)
    text = _SECRET_HEADER.sub(r"\1: [redacted]", text)
    text = _SECRET_JSON.sub(r"\1[redacted]", text)
    text = _URL_USERINFO.sub("//[redacted]@", text)
    return text[:limit] or type(error).__name__


def get(url, **kwargs):
    res = _http_session().get(url, timeout=TIMEOUT, **kwargs)
    res.raise_for_status()
    return res


def get_json(url, **kwargs):
    return get(url, **kwargs).json()


# ---------- helpers ----------

def clean(markup, limit=20000):
    """HTML (possibly entity-escaped) -> plain text."""
    if not markup:
        return ""
    text = BeautifulSoup(html.unescape(str(markup)), "html.parser").get_text(" ", strip=True)
    return re.sub(r"\s+", " ", text)[:limit]


def to_iso(value):
    """Dates arrive as ISO strings, unix seconds/milliseconds, or RFC 822. Return ISO or None."""
    if value in (None, ""):
        return None
    try:
        if isinstance(value, (int, float)):
            if value > 1e11:
                value /= 1000
            return datetime.fromtimestamp(value, tz=timezone.utc).isoformat()
        text = str(value).strip()
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            parsed = email.utils.parsedate_to_datetime(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat()
    except (ValueError, TypeError, OverflowError, OSError):
        return None


def pretty(slug):
    return re.sub(r"[-_]+", " ", slug).title()


def join(*parts):
    return ", ".join(str(p).strip() for p in parts if p and str(p).strip())


def normalize_url(url):
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    parts = urlsplit(str(url).strip())
    query = [(k, v) for k, v in parse_qsl(parts.query)
             if not k.lower().startswith("utm_") and k.lower() not in {"ref", "gh_src", "lever-source"}]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), ""))


def _text(value):
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _optional_text(value):
    """Return a trimmed string, or None for non-strings and blank values.

    Artifact fields such as ``employmentType`` must stay strings or null. Some
    providers return structured values for these fields, so never stringify a
    malformed value into the artifact.
    """
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text or None


def make_job(*, external_id, title, company, url, source, source_board_id,
             source_board_name, location="", posted=None, updated=None,
             description="", tags=None, remote=False, workplace_type=None,
             employment_type=None, salary_min=None, salary_max=None,
             salary_currency=None, department=None, application_url=None,
             raw=None):
    """Build one normalized artifact job, or return None when identity is missing.

    ``external_id`` must come from the provider. The collector never invents an
    identity from a URL or from title/company/location heuristics.
    """
    external_id = _text(external_id)
    title = _text(title)
    company = _text(company)
    url = _text(url)
    workplace_type = _optional_text(workplace_type)
    employment_type = _optional_text(employment_type)
    salary_currency = _optional_text(salary_currency)
    department = _optional_text(department)

    if not (external_id and title and company and url):
        return None

    if workplace_type is None and remote:
        workplace_type = "remote"

    if application_url is None:
        application_url = url

    return {
        "externalId": external_id,
        "source": source,
        "sourceBoardId": source_board_id,
        "sourceBoardName": source_board_name,
        "title": title,
        "company": company,
        "url": normalize_url(url),
        "applicationUrl": normalize_url(application_url),
        "location": clean(location, 200),
        "workplaceType": workplace_type,
        "employmentType": employment_type,
        "description": description or "",
        "postedAt": to_iso(posted),
        "updatedAt": to_iso(updated),
        "salaryMin": int(salary_min) if salary_min else None,
        "salaryMax": int(salary_max) if salary_max else None,
        "salaryCurrency": salary_currency,
        "department": department,
        "tags": [str(t) for t in (tags or []) if t],
        "raw": raw if isinstance(raw, dict) else {},
    }


def as_list(value):
    return value if isinstance(value, list) else ([value] if value else [])


def _response_object(data, source):
    if not isinstance(data, dict):
        raise ValueError(f"{source} returned an invalid response object.")
    return data


def _response_list(data, source, label):
    if not isinstance(data, list):
        raise ValueError(f"{source} returned an invalid {label} list.")
    return data


def _response_items(data, key, source):
    payload = _response_object(data, source)
    items = payload.get(key)
    if not isinstance(items, list):
        raise ValueError(f"{source} response is missing a valid {key!r} list.")
    return items


def _parse_records(records, source, slug, build):
    """Build jobs from provider records, counting malformed records instead of hiding them."""
    jobs, dropped = [], 0
    for record in records:
        if not isinstance(record, dict):
            dropped += 1
            continue
        try:
            job = build(record)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            dropped += 1
            continue
        if job is None:
            dropped += 1
        else:
            jobs.append(job)
    return jobs, dropped


def _record_error(source, dropped):
    return (
        f"{source}: {dropped} record(s) were skipped because provider "
        f"identity was missing or invalid."
    )


# ---------- job boards ----------

def remotive():
    """Blocked by compliance: Remotive's API terms prohibit submitting its jobs
    to third-party sites. The fetcher is kept for reference only; it is not in
    ``BOARDS`` and re-enabling it requires a new compliance review."""
    data = get_json("https://remotive.com/api/remote-jobs")
    records = _response_items(data, "jobs", "Remotive")
    jobs, dropped = _parse_records(
        records,
        "Remotive",
        None,
        lambda j: make_job(
            external_id=j.get("id"),
            title=j.get("title"),
            company=j.get("company_name"),
            url=j.get("url"),
            source="remotive",
            source_board_id="remotive:all",
            source_board_name="Remotive",
            location=j.get("candidate_required_location") or "Remote",
            posted=j.get("publication_date"),
            description=clean(j.get("description")),
            tags=[j.get("category")] + as_list(j.get("tags")),
            remote=True,
            employment_type=j.get("job_type"),
            raw=j,
        ),
    )
    if dropped:
        raise PartialSourceError(
            f"Remotive returned {dropped} malformed record(s).",
            jobs,
            [_record_error("remotive", dropped)],
            source="remotive",
        )
    return jobs


def remoteok():
    data = get_json("https://remoteok.com/api")
    raw_records = _response_list(data, "RemoteOK", "job")

    # RemoteOK starts the feed with a non-job legal/metadata object. Skip only
    # that object; any other record without a title is malformed, not hidden.
    records = []
    dropped = 0
    for index, record in enumerate(raw_records):
        if not isinstance(record, dict):
            dropped += 1
            continue
        if not record.get("position"):
            if index == 0 or "legal" in record:
                continue
            dropped += 1
            continue
        records.append(record)

    jobs, parse_dropped = _parse_records(
        records,
        "RemoteOK",
        None,
        lambda j: make_job(
            external_id=j.get("id") or j.get("slug"),
            title=j.get("position"),
            company=j.get("company"),
            url=j.get("url") or j.get("apply_url"),
            source="remoteok",
            source_board_id="remoteok:all",
            source_board_name="RemoteOK",
            location=j.get("location") or "Remote",
            posted=j.get("date"),
            description=clean(j.get("description")),
            tags=as_list(j.get("tags")),
            remote=True,
            salary_min=j.get("salary_min"),
            salary_max=j.get("salary_max"),
            salary_currency="USD",
            raw=j,
        ),
    )
    dropped += parse_dropped
    if dropped:
        raise PartialSourceError(
            f"RemoteOK returned {dropped} malformed record(s).",
            jobs,
            [_record_error("remoteok", dropped)],
            source="remoteok",
        )
    return jobs


WWR_FEEDS = ["remote-programming-jobs", "remote-devops-sysadmin-jobs", "remote-design-jobs",
             "remote-product-jobs", "remote-full-stack-programming-jobs"]


def weworkremotely():
    jobs, errors = [], []
    for feed in WWR_FEEDS:
        try:
            root = ET.fromstring(get(f"https://weworkremotely.com/categories/{feed}.rss").content)
        except (requests.RequestException, ET.ParseError) as err:
            errors.append(f"{feed}: {short_error(err)}")
            continue
        if root.tag.split("}")[-1].lower() != "rss":
            errors.append(f"{feed}: unexpected XML root {root.tag!r}.")
            continue
        for item in root.iter("item"):
            raw_title = (item.findtext("title") or "").strip()
            company, _, title = raw_title.partition(": ")
            if not title:
                company, title = "", raw_title
            job = make_job(
                external_id=item.findtext("guid"),
                title=title,
                company=company,
                url=item.findtext("link"),
                source="weworkremotely",
                source_board_id="weworkremotely:all",
                source_board_name="We Work Remotely",
                location=item.findtext("region") or "Remote",
                posted=item.findtext("pubDate"),
                description=clean(item.findtext("description")),
                tags=[item.findtext("category")],
                remote=True,
                raw={child.tag: (child.text or "").strip() for child in item},
            )
            if job:
                jobs.append(job)
            else:
                errors.append(f"{feed}: item missing provider identity.")

    if not jobs and errors:
        raise RuntimeError("We Work Remotely returned no usable jobs: " + "; ".join(errors))
    if errors:
        raise PartialSourceError(
            f"{len(errors)} We Work Remotely item(s) or feed(s) failed.",
            jobs,
            errors,
        )
    return jobs


def jobicy():
    data = get_json("https://jobicy.com/api/v2/remote-jobs", params={"count": 100})
    records = _response_items(data, "jobs", "Jobicy")
    jobs, dropped = _parse_records(
        records,
        "Jobicy",
        None,
        lambda j: make_job(
            external_id=j.get("id"),
            title=j.get("jobTitle"),
            company=j.get("companyName"),
            url=j.get("url"),
            source="jobicy",
            source_board_id="jobicy:all",
            source_board_name="Jobicy",
            location=join(*as_list(j.get("jobGeo"))) or "Remote",
            posted=j.get("pubDate"),
            description=clean(j.get("jobDescription") or j.get("jobExcerpt")),
            tags=as_list(j.get("jobIndustry")) + as_list(j.get("jobLevel")),
            remote=True,
            employment_type=j.get("jobType"),
            raw=j,
        ),
    )
    if dropped:
        raise PartialSourceError(
            f"Jobicy returned {dropped} malformed record(s).",
            jobs,
            [_record_error("jobicy", dropped)],
            source="jobicy",
        )
    return jobs


def himalayas():
    # Deliberate sample: Himalayas reports >100k jobs and offset pagination is
    # deprecated. Collect up to 200 per run. This is a job board, so
    # fullCoverage is always false and no lifecycle closure depends on it.
    jobs, errors = [], []
    for page in range(10):
        try:
            data = get_json("https://himalayas.app/jobs/api", params={"limit": 20, "offset": page * 20})
            batch = _response_items(data, "jobs", "Himalayas")
        except (requests.RequestException, ValueError) as err:
            if jobs:
                raise PartialSourceError(
                    f"Himalayas page {page + 1} failed after earlier pages succeeded.",
                    jobs,
                    [short_error(err)],
                ) from err
            raise
        batch_jobs, dropped = _parse_records(
            batch,
            "Himalayas",
            None,
            lambda j: make_job(
                external_id=j.get("guid") or j.get("id"),
                title=j.get("title"),
                company=j.get("companyName"),
                url=j.get("applicationLink") or j.get("guid"),
                source="himalayas",
                source_board_id="himalayas:all",
                source_board_name="Himalayas",
                location=join(*as_list(j.get("locationRestrictions"))) or "Remote",
                posted=j.get("pubDate"),
                description=clean(j.get("description") or j.get("excerpt")),
                tags=as_list(j.get("categories")) + as_list(j.get("seniority")),
                remote=True,
                salary_min=j.get("minSalary") if j.get("currency") in (None, "USD") else None,
                salary_max=j.get("maxSalary") if j.get("currency") in (None, "USD") else None,
                salary_currency=j.get("currency"),
                raw=j,
            ),
        )
        jobs.extend(batch_jobs)
        if dropped:
            errors.append(_record_error("himalayas", dropped))
        if len(batch) < 20:
            break
    if errors:
        raise PartialSourceError(
            "Himalayas returned jobs but not every record was readable.",
            jobs,
            errors,
        )
    return jobs


ADZUNA_QUERIES = [
    "software engineer", "software developer", "frontend developer", "backend developer",
    "data scientist", "data analyst", "data engineer", "machine learning engineer",
    "devops engineer", "cloud engineer", "cybersecurity analyst", "ux designer",
    "product designer", "product manager", "qa engineer", "it support", "systems administrator",
    "network engineer",
]


def adzuna():
    """Aggregator that lists jobs from employers of every kind: this is how tech roles at
    non-tech companies get in. Needs free keys from developer.adzuna.com."""
    app_id, app_key = os.environ["ADZUNA_APP_ID"], os.environ["ADZUNA_APP_KEY"]
    country = os.environ.get("ADZUNA_COUNTRY", "us")
    # Deliberate sample: two pages per query. Adzuna is an aggregator, so
    # fullCoverage stays false; request/record failures are still reported.
    jobs, errors = [], []
    for query in ADZUNA_QUERIES:
        for page in (1, 2):
            try:
                data = get_json(f"https://api.adzuna.com/v1/api/jobs/{country}/search/{page}", params={
                    "app_id": app_id, "app_key": app_key, "results_per_page": 50, "what": query,
                    "max_days_old": 14, "sort_by": "date", "content-type": "application/json"})
                records = _response_items(data, "results", "Adzuna")
            except (requests.RequestException, ValueError) as err:
                errors.append(f"{query} page {page}: {short_error(err)}")
                break
            page_jobs, dropped = _parse_records(
                records,
                "Adzuna",
                None,
                lambda r: make_job(
                    external_id=r.get("id"),
                    title=r.get("title"),
                    company=(r.get("company") or {}).get("display_name"),
                    url=r.get("redirect_url"),
                    source="adzuna",
                    source_board_id="adzuna:all",
                    source_board_name="Adzuna",
                    location=(r.get("location") or {}).get("display_name"),
                    posted=r.get("created"),
                    description=clean(r.get("description")),
                    tags=[(r.get("category") or {}).get("label")],
                    employment_type=r.get("contract_time") or r.get("contract_type"),
                    salary_min=(
                        None
                        if str(r.get("salary_is_predicted", "0")) == "1"
                        else r.get("salary_min")
                    ),
                    salary_max=(
                        None
                        if str(r.get("salary_is_predicted", "0")) == "1"
                        else r.get("salary_max")
                    ),
                    salary_currency="USD",
                    raw=r,
                ),
            )
            jobs.extend(page_jobs)
            if dropped:
                errors.append(_record_error("adzuna", dropped))

    if not jobs and errors:
        raise RuntimeError("Adzuna returned no jobs: " + "; ".join(errors))
    if errors:
        raise PartialSourceError(
            f"{len(errors)} Adzuna request(s) or record(s) failed.",
            jobs,
            errors,
        )
    return jobs


def usajobs():
    """US federal jobs, IT management series (2210). Free key from developer.usajobs.gov."""
    headers = {"Host": "data.usajobs.gov", "User-Agent": os.environ["USAJOBS_EMAIL"],
               "Authorization-Key": os.environ["USAJOBS_API_KEY"]}
    # Deliberate sample: two pages per run. USAJobs is a job board, not a company
    # board, so fullCoverage stays false and no lifecycle closure depends on it.
    jobs, errors = [], []
    for page in (1, 2):
        try:
            data = get_json("https://data.usajobs.gov/api/search", headers=headers, params={
                "JobCategoryCode": "2210", "ResultsPerPage": 250, "Page": page, "DatePosted": 30})
            search = _response_object(data, "USAJobs").get("SearchResult")
            if not isinstance(search, dict):
                raise ValueError("USAJobs response is missing a valid 'SearchResult' object.")
            items = search.get("SearchResultItems")
            if not isinstance(items, list):
                raise ValueError("USAJobs response is missing a valid 'SearchResultItems' list.")
        except (requests.RequestException, ValueError) as err:
            errors.append(f"page {page}: {short_error(err)}")
            break

        page_jobs, dropped = _parse_records(
            items,
            "USAJobs",
            None,
            lambda item: _usajobs_job(item),
        )
        jobs.extend(page_jobs)
        if dropped:
            errors.append(_record_error("usajobs", dropped))
        if len(items) < 250:
            break

    if not jobs and errors:
        raise RuntimeError("USAJobs returned no jobs: " + "; ".join(errors))
    if errors:
        raise PartialSourceError(
            f"{len(errors)} USAJobs request(s) or record(s) failed.",
            jobs,
            errors,
        )
    return jobs


def _usajobs_job(item):
    d = item.get("MatchedObjectDescriptor") or {}
    remuneration = d.get("PositionRemuneration") or [{}]
    pay = remuneration[0] if isinstance(remuneration, list) and remuneration else {}
    if not isinstance(pay, dict):
        pay = {}
    yearly = pay.get("RateIntervalCode") == "PA"
    details = (d.get("UserArea") or {}).get("Details") or {}
    categories = d.get("JobCategory") or []
    return make_job(
        external_id=item.get("MatchedObjectId") or d.get("PositionID"),
        title=d.get("PositionTitle"),
        company=d.get("OrganizationName"),
        url=d.get("PositionURI"),
        source="usajobs",
        source_board_id="usajobs:all",
        source_board_name="USAJobs",
        location=d.get("PositionLocationDisplay"),
        posted=d.get("PublicationStartDate"),
        description=clean(details.get("JobSummary")),
        tags=[
            category.get("Name")
            for category in categories
            if isinstance(category, dict) and category.get("Name")
        ],
        salary_min=float(pay["MinimumRange"]) if yearly and pay.get("MinimumRange") else None,
        salary_max=float(pay["MaximumRange"]) if yearly and pay.get("MaximumRange") else None,
        salary_currency="USD",
        raw=item,
    )


@dataclass(frozen=True)
class Board:
    key: str
    name: str
    fn: Callable
    every_hours: int = 6          # how often this source is worth hitting
    rank: int = 2                 # 1 company board, 2 job board, 3 aggregator
    source_type: str = "job-board"
    env: tuple = ()               # environment variables it needs
    full_coverage: bool = False

    @property
    def source_board_id(self):
        return f"{self.key}:all"

    def missing_env(self):
        return [v for v in self.env if not os.environ.get(v)]

    def due(self, now):
        """Cron runs every 3 hours; run this source on every Nth run. Uses 3-hour slots so a
        delayed GitHub run doesn't skip a source."""
        step = max(1, self.every_hours // 3)
        return (now.hour // 3) % step == 0


BOARDS = [
    # Remotive is intentionally absent: its API terms prohibit submitting its
    # jobs to third-party sites, and config/source-compliance.json marks it
    # "prohibited". Both the collector and the TypeScript registry enforce that
    # record, so re-adding this Board would still not collect.
    Board("remoteok", "RemoteOK", remoteok, every_hours=6),
    Board("weworkremotely", "We Work Remotely", weworkremotely, every_hours=6),
    Board("jobicy", "Jobicy", jobicy, every_hours=12),
    Board("himalayas", "Himalayas", himalayas, every_hours=6),
    Board("adzuna", "Adzuna", adzuna, every_hours=12, rank=3, source_type="aggregator",
          env=("ADZUNA_APP_ID", "ADZUNA_APP_KEY")),
    Board("usajobs", "USAJobs", usajobs, every_hours=12, env=("USAJOBS_API_KEY", "USAJOBS_EMAIL")),
]


# ---------- company boards ----------

def fetch_greenhouse(slug, name=None):
    source_board_name = name or pretty(slug)
    data = get_json(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", params={"content": "true"})
    records = _response_items(data, "jobs", "Greenhouse")
    jobs, dropped = _parse_records(
        records,
        "Greenhouse",
        slug,
        lambda j: make_job(
            external_id=j.get("id"),
            title=j.get("title"),
            company=source_board_name,
            url=j.get("absolute_url"),
            source="greenhouse",
            source_board_id=f"greenhouse:{slug}",
            source_board_name=source_board_name,
            location=(j.get("location") or {}).get("name"),
            posted=j.get("first_published"),
            updated=j.get("updated_at"),
            description=clean(j.get("content")),
            tags=[d.get("name") for d in j.get("departments") or []],
            department=join(*[d.get("name") for d in j.get("departments") or []]) or None,
            raw=j,
        ),
    )
    if dropped:
        raise PartialSourceError(
            f"Greenhouse returned {dropped} malformed record(s).",
            jobs,
            [_record_error("greenhouse", dropped)],
            source="greenhouse",
            slug=slug,
        )
    return jobs


def fetch_lever(slug, name=None):
    source_board_name = name or pretty(slug)
    data = get_json(f"https://api.lever.co/v0/postings/{slug}", params={"mode": "json"})
    records = _response_list(data, "Lever", "posting")
    jobs, dropped = _parse_records(
        records,
        "Lever",
        slug,
        lambda j: make_job(
            external_id=j.get("id"),
            title=j.get("text"),
            company=source_board_name,
            url=j.get("hostedUrl"),
            application_url=j.get("applyUrl") or j.get("hostedUrl"),
            source="lever",
            source_board_id=f"lever:{slug}",
            source_board_name=source_board_name,
            location=(j.get("categories") or {}).get("location"),
            posted=j.get("createdAt"),
            description=clean(j.get("descriptionPlain")),
            tags=[
                (j.get("categories") or {}).get("team"),
                (j.get("categories") or {}).get("department"),
                (j.get("categories") or {}).get("commitment"),
            ],
            workplace_type=j.get("workplaceType"),
            remote=j.get("workplaceType") == "remote",
            employment_type=(j.get("categories") or {}).get("commitment"),
            department=(j.get("categories") or {}).get("department")
            or (j.get("categories") or {}).get("team"),
            raw=j,
        ),
    )
    if dropped:
        raise PartialSourceError(
            f"Lever returned {dropped} malformed record(s).",
            jobs,
            [_record_error("lever", dropped)],
            source="lever",
            slug=slug,
        )
    return jobs


def fetch_ashby(slug, name=None):
    source_board_name = name or pretty(slug)
    data = get_json(f"https://api.ashbyhq.com/posting-api/job-board/{slug}")
    raw_records = _response_items(data, "jobs", "Ashby")
    invalid = sum(1 for record in raw_records if not isinstance(record, dict))
    records = [
        record
        for record in raw_records
        if isinstance(record, dict) and record.get("isListed", True)
    ]
    jobs, dropped = _parse_records(
        records,
        "Ashby",
        slug,
        lambda j: make_job(
            external_id=j.get("id"),
            title=j.get("title"),
            company=source_board_name,
            url=j.get("jobUrl"),
            source="ashby",
            source_board_id=f"ashby:{slug}",
            source_board_name=source_board_name,
            location=j.get("location"),
            posted=j.get("publishedAt"),
            updated=j.get("updatedAt"),
            description=clean(j.get("descriptionPlain") or j.get("descriptionHtml")),
            tags=[j.get("department"), j.get("team")],
            workplace_type="remote" if j.get("isRemote") else None,
            remote=bool(j.get("isRemote")),
            employment_type=j.get("employmentType"),
            department=j.get("department") or j.get("team"),
            raw=j,
        ),
    )
    dropped += invalid
    if dropped:
        raise PartialSourceError(
            f"Ashby returned {dropped} malformed record(s).",
            jobs,
            [_record_error("ashby", dropped)],
            source="ashby",
            slug=slug,
        )
    return jobs


def fetch_workable(slug, name=None):
    data = get_json(f"https://apply.workable.com/api/v1/widget/accounts/{slug}", params={"details": "true"})
    payload = _response_object(data, "Workable")
    board_name = payload.get("name")
    source_board_name = name or (board_name if isinstance(board_name, str) else None) or pretty(slug)
    records = _response_items(payload, "jobs", "Workable")
    jobs, dropped = _parse_records(
        records,
        "Workable",
        slug,
        lambda j: make_job(
            external_id=j.get("shortcode") or j.get("id"),
            title=j.get("title"),
            company=source_board_name,
            url=j.get("url") or j.get("shortlink"),
            application_url=j.get("application_url") or j.get("url") or j.get("shortlink"),
            source="workable",
            source_board_id=f"workable:{slug}",
            source_board_name=source_board_name,
            location=join(j.get("city"), j.get("state"), j.get("country")),
            posted=j.get("published_on") or j.get("created_at"),
            updated=j.get("updated_at"),
            description=clean(j.get("description")),
            tags=[j.get("department"), j.get("employment_type")],
            remote=bool(j.get("telecommuting")),
            employment_type=j.get("employment_type"),
            department=j.get("department"),
            raw=j,
        ),
    )
    if dropped:
        raise PartialSourceError(
            f"Workable returned {dropped} malformed record(s).",
            jobs,
            [_record_error("workable", dropped)],
            source="workable",
            slug=slug,
        )
    return jobs


def fetch_recruitee(slug, name=None):
    data = get_json(f"https://{slug}.recruitee.com/api/offers/")
    payload = _response_object(data, "Recruitee")
    board_name = payload.get("company_name")
    source_board_name = name or (board_name if isinstance(board_name, str) else None) or pretty(slug)
    records = _response_items(payload, "offers", "Recruitee")
    jobs, dropped = _parse_records(
        records,
        "Recruitee",
        slug,
        lambda j: make_job(
            external_id=j.get("id"),
            title=j.get("title"),
            company=j.get("company_name") or source_board_name,
            url=j.get("careers_url"),
            application_url=j.get("careers_apply_url") or j.get("careers_url"),
            source="recruitee",
            source_board_id=f"recruitee:{slug}",
            source_board_name=source_board_name,
            location=j.get("location"),
            posted=j.get("published_at"),
            description=clean(j.get("description")),
            tags=[j.get("department")],
            remote=bool(j.get("remote")),
            employment_type=j.get("employment_type_code"),
            department=j.get("department"),
            raw=j,
        ),
    )
    if dropped:
        raise PartialSourceError(
            f"Recruitee returned {dropped} malformed record(s).",
            jobs,
            [_record_error("recruitee", dropped)],
            source="recruitee",
            slug=slug,
        )
    return jobs


SMARTRECRUITERS_SECTIONS = (
    "companyDescription",
    "jobDescription",
    "qualifications",
    "additionalInformation",
)


def _smartrecruiters_description(payload):
    """Extract readable text from a SmartRecruiters jobAd payload."""
    job_ad = payload.get("jobAd") if isinstance(payload, dict) else None
    sections = job_ad.get("sections") if isinstance(job_ad, dict) else None
    if not isinstance(sections, dict):
        return ""
    parts = []
    for key in SMARTRECRUITERS_SECTIONS:
        section = sections.get(key)
        if isinstance(section, dict):
            text = clean(section.get("text"))
            if text:
                parts.append(text)
    return "\n\n".join(parts)


def fetch_smartrecruiters(slug, name=None):
    jobs, offset, errors = [], 0, []
    fetched = 0
    total = None
    source_board_name = name or pretty(slug)

    while offset < 500:
        try:
            data = get_json(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings",
                            params={"limit": 100, "offset": offset})
            payload = _response_object(data, "SmartRecruiters")
            batch = payload.get("content")
            if not isinstance(batch, list):
                raise ValueError("SmartRecruiters response is missing a valid 'content' list.")
        except (requests.RequestException, ValueError) as err:
            if jobs:
                raise PartialSourceError(
                    f"SmartRecruiters page at offset {offset} failed after earlier pages succeeded.",
                    jobs,
                    [short_error(err)],
                    source="smartrecruiters",
                    slug=slug,
                ) from err
            raise

        if total is None and isinstance(payload.get("totalFound"), int):
            total = payload["totalFound"]

        for j in batch:
            if not isinstance(j, dict):
                errors.append("SmartRecruiters returned a non-object posting record.")
                continue

            try:
                loc = j.get("location") or {}
                if not isinstance(loc, dict):
                    loc = {}
                company_name = j.get("company")
                if not isinstance(company_name, dict):
                    company_name = {}
                department = j.get("department")
                if not isinstance(department, dict):
                    department = {}
                employment_type = j.get("typeOfEmployment")
                if not isinstance(employment_type, dict):
                    employment_type = {}

                description = _smartrecruiters_description(j)
                if not description:
                    try:
                        description = _smartrecruiters_description(
                            get_json(
                                "https://api.smartrecruiters.com/v1/companies/"
                                f"{slug}/postings/{j.get('id')}"
                            )
                        )
                    except (
                        requests.RequestException,
                        AttributeError,
                        TypeError,
                        ValueError,
                    ) as err:
                        errors.append(
                            f"posting {j.get('id')} description: {short_error(err)}"
                        )

                job = make_job(
                    external_id=j.get("id"),
                    title=j.get("name"),
                    company=company_name.get("name") or source_board_name,
                    url=f"https://jobs.smartrecruiters.com/{slug}/{j.get('id')}",
                    source="smartrecruiters",
                    source_board_id=f"smartrecruiters:{slug}",
                    source_board_name=source_board_name,
                    location=join(loc.get("city"), loc.get("region"), loc.get("country")),
                    posted=j.get("releasedDate"),
                    description=description,
                    tags=[department.get("label")],
                    remote=bool(loc.get("remote")),
                    employment_type=employment_type.get("label"),
                    department=department.get("label"),
                    raw=j,
                )
            except (AttributeError, IndexError, KeyError, TypeError, ValueError) as err:
                errors.append(
                    f"posting {j.get('id') or '(unknown)'} is unreadable: "
                    f"{short_error(err)}"
                )
                continue

            if job:
                jobs.append(job)
            else:
                errors.append(
                    f"posting {j.get('id') or '(unknown)'} is missing provider identity."
                )

        fetched += len(batch)
        offset += len(batch)

        if not batch:
            break
        if total is not None and fetched >= total:
            break
        if len(batch) < 100:
            if total is not None and fetched < total:
                errors.append(
                    f"SmartRecruiters returned a short page "
                    f"({fetched} of {total} postings)."
                )
            break

    if total is None:
        errors.append(
            "SmartRecruiters did not report totalFound, so complete "
            "coverage could not be confirmed."
        )
    elif fetched < total:
        errors.append(
            f"SmartRecruiters coverage stopped at {fetched} of {total} postings."
        )

    if errors:
        raise PartialSourceError(
            "SmartRecruiters returned jobs but not every posting could be read completely.",
            jobs,
            errors,
            source="smartrecruiters",
            slug=slug,
        )

    return jobs


FETCHERS = {
    "greenhouse": fetch_greenhouse,
    "lever": fetch_lever,
    "ashby": fetch_ashby,
    "workable": fetch_workable,
    "recruitee": fetch_recruitee,
    "smartrecruiters": fetch_smartrecruiters,
}


def slug_guesses(name):
    base = re.sub(r"\b(inc|llc|ltd|corp|co)\b\.?", "", name, flags=re.I).strip()
    guesses = [re.sub(r"[^a-z0-9]", "", base.lower()),
               re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-"),
               re.sub(r"[^A-Za-z0-9]", "", base)]
    return list(dict.fromkeys(g for g in guesses if g))


def _is_not_found(error):
    response = getattr(error, "response", None)
    return getattr(response, "status_code", None) == 404


def resolve_company(name):
    """Work out which hiring platform a company uses. -> (ats, slug, jobs) or None.

    A 404/empty probe means "no board here". Network, rate-limit, server, or
    malformed-response failures are raised so discovery and collection can record
    an error instead of silently reporting that the company has no board.
    """
    failures = []
    empty_probe = None

    for slug in slug_guesses(name):
        for ats, fetch in FETCHERS.items():
            try:
                jobs = fetch(slug, name)
            except PartialSourceError as error:
                if error.source is None:
                    error.source = ats
                if error.slug is None:
                    error.slug = slug
                raise
            except requests.HTTPError as error:
                if not _is_not_found(error):
                    failures.append(f"{ats}:{slug}: {short_error(error)}")
                continue
            except (requests.RequestException, AttributeError, TypeError, ValueError) as error:
                failures.append(f"{ats}:{slug}: {short_error(error)}")
                continue
            if jobs:
                return ats, slug, jobs
            if empty_probe is None:
                empty_probe = (ats, slug, [])

    if failures:
        raise CompanyResolutionError(name, failures)
    return empty_probe


def fetch_company(row):
    """``row`` is a local company definition. -> (ats, slug, jobs).

    Raises LookupError if no public board was found.
    """
    ats, slug = row.get("ats"), row.get("slug")
    if ats and slug:
        if ats not in FETCHERS:
            raise LookupError(f"unsupported ATS: {ats}")
        try:
            jobs = FETCHERS[ats](slug, row["name"])
        except PartialSourceError as error:
            if error.source is None:
                error.source = ats
            if error.slug is None:
                error.slug = slug
            raise
        return ats, slug, jobs

    found = resolve_company(row["name"])
    if not found:
        raise LookupError("no public job board found for this name")
    return found
