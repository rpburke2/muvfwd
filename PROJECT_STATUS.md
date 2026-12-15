# MuvFwd — Project Status

Last verified: 2026-12-14
Branch: `main` | HEAD: `b6a0560` (Refresh MuvFwd job listings)
Remote: `origin` (GitHub) | Working tree: Phase 0 changes are implemented and uncommitted; `opencode.jsonc` remains untracked

## 1. Project overview

MuvFwd is a technology-focused job discovery platform. It collects public job listings from employer ATS boards and public job boards, validates and normalizes them, tracks listing lifecycle, classifies technical relevance, and publishes a static public feed that can be browsed without an account.

**Stack:** React 19 + Vite 8 + TypeScript 5.9 (frontend), Node.js 24 (ingestion and publishing), Python 3.12 (external collection only), Supabase (auth/data), React Router 7, GitHub Actions (scheduled refresh), Vercel Analytics.

**Core requirements:**
- Aggregate public listings from supported ATS and job-board sources.
- Reject malformed, duplicate, or unsafe records before publication.
- Track first-seen, missing, and retired listings without resurrecting stale data.
- Keep coverage focused on technology roles and career areas.
- Publish only validated, relevant/review listings to `public/jobs.json`.
- Allow browsing and applying without login; reserve accounts for saved jobs.

## 2. Completed work

| Work | Commit | Verified result |
|---|---|---|
| Initial automated verification baseline | `65fe162` | Added `npm test` with lifecycle, quality, relevance, freshness, URL-safety, and HTTP tests; CI runs check, test, and build. |
| Priority 1 — External URL handling hardening | `396ec81` | Added `safeExternalUrl`; applies URL safety to job and profile links. |
| Priority 2 — ATS connector HTTP reliability | `f2073c5` | Added centralized `fetchJson` with no redirects, JSON-only responses, size caps, retry/backoff, and sanitized errors. |
| Source coverage expansion | `fcd01a6` | Added five verified boards: Affirm, Reddit, Robinhood (Greenhouse); Sierra, Supabase (Ashby). |
| Batch 1 — Standalone Python collector | `4340faf` | Versioned collection artifact with validation and atomic writes; provider fetchers; collector/discovery CLIs; 59 offline Python tests; pinned dependencies. |
| Batch 2 — Python integration, pagination, autocomplete | `3c17a43` | TypeScript artifact adapter, source registry and lifecycle integration, GitHub Actions collection step, 20-item pagination, and search autocomplete with tests. |
| Provider field normalization fix | `3d62421` | Optional provider string fields are normalized to `null` instead of leaking structured values. |
| Python artifact deduplication | `64db359` | Duplicate job identities are collapsed deterministically across collection results, keeping the most complete record. |
| Latest scheduled refresh | `b6a0560` | Refreshed `public/jobs.json` and `state/job-lifecycle.json` from the Python + TypeScript pipeline. |
| Phase 0 — Verified source registry and operations baseline | Uncommitted | Explicit ATS company seeds, fail-closed registry validation, isolated source-health reporting, and read-only feed-delivery audit with gzip and Brotli measurement. |
| Source compliance review and Remotive removal | Uncommitted | Per-source terms review recorded in `config/source-compliance.json`; Remotive removed from collection and publication; compliance enforced by the Python collector, registry validation, artifact import, and publishing; conditional feed attribution; governance tests and `SOURCE_COMPLIANCE.md`. |

**Current verification (run 2026-12-15):**
- `npm test` — 142 passed, 0 failed (includes the source-compliance governance tests).
- `python -m unittest discover -s scrapers/tests` — 124 passed, 0 failed.
- `npm run check` — all three TypeScript configurations pass.
- `npm run build` — production build succeeds.
- `npm run audit:feed` — read-only; current feed 3,688 jobs, 28,544,107 raw bytes (28.5 MB), 5,066,008 gzip bytes (5.1 MB), and 2,830,108 Brotli bytes (2.8 MB), with labeled projections at 6,000, 8,500, and 10,000 jobs.
- Source compliance: the collection artifact on disk (2026-12-15, generated before the removal) has 23 results; importing it now drops Remotive and the two skipped optional feeds, yielding 20 artifact configs, and the combined registry is 30 active sources (26 direct boards, 4 feeds) with no validation errors. `output/source-health.json` still describes the pre-removal run until the next refresh.
- Lifecycle is unchanged by publication: 5,365 records, 5,224 active, 141 missing, 0 retired. Remotive's 12 historical records are retained but are never published, and removing the source did not retire any listing.
- `public/jobs.json` was republished on 2026-12-15: 3,688 listings, 0 Remotive listings.

## 3. Current architecture

**Python collection (`scrapers/`)** — discovery and collection only:
- Reads public provider APIs/pages for job boards (`remoteok`, `weworkremotely`, `jobicy`, `himalayas`, plus `adzuna` and `usajobs` when credentials exist and their terms are approved) and company ATS boards. Every source is gated by `config/source-compliance.json`.
- Writes one versioned `output/collection-artifact.json` via atomic replacement.
- Records per-source status (`success`, `empty`, `partial`, `failed`, `skipped`), timestamps, counts, errors, warnings, and `fullCoverage`.
- Failed or partial sources are never reported as successful empties. Sampled aggregators always report `fullCoverage: false`.
- Performs no Supabase writes, no relevance filtering, no lifecycle decisions, and no publishing.

**TypeScript ingestion** — `src/pipeline/runIngestion.ts` owns orchestration and `src/pipeline/sourceConfig.ts` owns the validated source registry:
- 10 native boards — GitLab, Oscar Health, Affirm, Reddit, and Robinhood (Greenhouse); Palantir (Lever); Ramp, Notion, Sierra, and Supabase (Ashby).
- `src/pipeline/collectionArtifact.ts` validates the Python artifact (schema, timestamps and ordering, source/job consistency, per-source freshness) and maps records into the `Job` model. Board identity is preserved from provider IDs; no URL or title heuristics.
- Artifact boards already owned by a native connector are skipped, so the same provider board is not collected twice.
- A failed or partial artifact result that cannot be mapped to a supported source/board identity stops ingestion instead of degrading to a warning. Successful unknown sources are still skipped with a warning rather than importing an unsupported identity.
- Artifact `failed` boards preserve previous data and fail the run; `partial`/sampled boards import observed jobs but never close listings by absence. Complete company boards participate in normal lifecycle reconciliation.
- Quality validation and lifecycle reconciliation remain TypeScript responsibilities.
- Atomic writes to `output/all-jobs.json`, per-board snapshots, and `state/job-lifecycle.json`.

**Validation** — `src/utils/jobQuality.ts` requires stable IDs, company/title, HTTP(S) URLs with no embedded credentials, valid dates/salary/location shapes, normalizes optional tags, and detects duplicates by `source:sourceBoardId:externalId`.

**Lifecycle** — `src/utils/jobLifecycle.ts`: `active` → `missing` after absence from a successful complete board refresh; retirement requires **both** 3 consecutive misses **and** 14 elapsed days. Failed board refreshes do not increment misses, and sampled artifact boards cannot increment misses or retire listings.

**Relevance** — `src/utils/jobRelevance.ts` classifies 14 career areas, excludes clearly non-technical roles, and labels records `relevant`, `review`, or `excluded`. Publishing includes `relevant` and `review` only.

**Publishing** — `src/pipeline/publishJobs.ts` re-validates `output/all-jobs.json`, re-applies classification, writes `public/jobs.json` atomically, and blocks zero-job or suspicious >50% feed reductions.

**Source health** — `src/pipeline/sourceHealth.ts` builds a versioned, per-source report from the same ingestion results used for publishing. It records direct employer boards separately from public feeds, including status, coverage, counts, lifecycle transitions, and errors. A healthy empty observation is reported as success, and sources without an explicit kind are rejected rather than assumed direct. The report is written atomically only after the job/lifecycle transaction commits; report build or write failures are logged and never block or roll back publishing. Skipped optional sources (for example Adzuna and USAJobs without credentials) are listed separately and do not change the 26 direct-board / 4 feed totals.

**Feed-delivery audit** — `src/pipeline/auditFeedDelivery.ts` is a read-only command (`npm run audit:feed`) that measures raw, gzip, and Brotli size for the current public feed and reports clearly labeled projections at 6,000, 8,500, and 10,000 jobs. Byte sizes use decimal units, and the JSON output contains exact byte counts. It never writes job data, lifecycle state, or the public feed.

**Frontend** — `src/App.tsx` is the public discovery page; `src/AppRouter.tsx` protects `/app` (job seeker), employer routes, and `/admin`. Results render 20 jobs per page with Previous/Next, numbered pages, visible result range, and page changes that reset on search, filter, or sort changes. Search autocomplete is built only from loaded titles, companies, skills, and locations, debounced, and supports click, Enter, arrow keys, Escape, and outside-click dismissal. All external job content is rendered as text. Saving jobs is not implemented; the save dialog explicitly says it is unavailable and browsing remains account-free.

**Current data:** `public/jobs.json` reflects the 2026-12-15 publication: 3,688 listings from 30 boards — 26 direct employer boards (10 native TypeScript connectors plus 16 verified ATS company seeds) and 4 public feeds. Remotive is removed from collection and publication, so the feed contains no Remotive listings.

## 4. Security requirements

- **Untrusted external content:** ATS responses, job-board responses, Python artifact records, job descriptions, source/application URLs, tags, and stored profile values are untrusted. No HTML is rendered with `dangerouslySetInnerHTML`.
- **URL safety:** only HTTP(S); reject `javascript:`, `data:`, relative/protocol-relative URLs, and embedded credentials before rendering links.
- **HTTP safety:** no redirects, JSON content types only, response-size caps, bounded retries, and no response bodies in error messages.
- **Artifact trust boundary:** schema, freshness, counts, source/job consistency, and stable identity are re-validated in TypeScript. Invalid, stale, or missing artifacts never become empty successful sources.
- **Credential protection:** Supabase and optional Adzuna/USAJobs configuration comes from ignored `.env*` files or CI secrets; secrets must never be committed, logged, or placed in job data.
- **QA boundary:** QA/Security verifies independently and does not modify source, tests, configuration, dependencies, or Git history.
- **Publishing authority:** deployment, commits, pushes, and production changes remain Founder-approved. The scheduled workflow writes only refreshed job data and lifecycle state.

## 5. Important product decisions

- **No-login browsing:** the public feed and job application links work without an account.
- **Accounts only for saved jobs:** accounts should not gate discovery. *Current state:* saving jobs is not implemented; accounts currently support job-seeker profiles, employer onboarding, and admin.
- **Technology-focused coverage:** prioritize technical career areas and exclude unrelated occupations.
- **Avoid unnecessary UI scope:** extend the existing discovery, filtering, and publishing flow rather than adding unrelated screens.
- **Client-side pagination:** the feed is a static `public/jobs.json`; pagination reduces rendered cards and DOM work, not the initial JSON transfer. True server-side paging would require an API/backend change outside this batch.

## 6. Upcoming priorities

**Phase 0 — Review and commit** — implemented, pending Founder approval
- Review the verified ATS company registry, fail-closed registry validation, isolated source-health reporting, and read-only feed-delivery audit.
- After approval: commit Phase 0, then observe one scheduled refresh before expanding source coverage further.

**Next source coverage tranche**
- Workable, Personio, and Teamtailor remain listed in `JobSource` but have no native connectors; Python supports Workable, Recruitee, and SmartRecruiters through the artifact.
- Add employer boards only after verifying their public ATS endpoint and stable provider IDs.

## 7. Outstanding items

- **Company registry:** `scrapers/companies.json` contains explicitly verified `{name, ats, slug}` definitions. The collector rejects name-only, malformed, unsupported-ATS, duplicate, or unsafe-slug entries instead of guessing a board. Spotify is intentionally not tracked and remains eligible for discovery review.
- **Absent/skipped artifact boards:** records for a board that is missing from the current artifact, or skipped because optional credentials are absent, are preserved without accumulating misses. There is no automatic retirement path for a permanently removed board; retirement must be handled by an explicit migration/registry.
- **Frontend interaction tests:** pagination and autocomplete are covered by pure helper tests, but there are no DOM/component tests for outside-click, keyboard, page-reset, or markup behavior.
- **Optional CI credentials:** Adzuna and USAJobs are skipped when their environment variables are absent; add repository secrets if those sources should be active. The workflow currently runs the collector without `--scheduled`, so every configured source is attempted each run rather than honoring per-source `every_hours` intervals.
- **Saved jobs:** product decision exists, but the feature is not implemented; the current save button opens an "unavailable" dialog.
- **Project documentation:** root `README.md` remains empty and is superseded by this document; there is no `AGENTS.md`.
- **Untracked local files:** `opencode.jsonc` is outside Git.
- **Live validation:** the current Phase 0 changes need one successful GitHub Actions run before they are production-verified. The source-health artifact upload step in `.github/workflows/refresh-jobs.yml` is still pending because workflow edits are denied by local permissions.

## 8. Verification commands

```sh
npm test
npm run check
npm run build
npm run audit:feed
python -m unittest discover -s scrapers/tests
```

The scheduled workflow (`.github/workflows/refresh-jobs.yml`) runs Python setup and pinned dependency install, Python tests, `npm ci`, `npm run check`, `npm test`, `npm run ingest:build`, the Python collector, TypeScript ingestion with `MUVFWD_REQUIRE_ARTIFACT=1`, publishing, and the production build four times daily.
