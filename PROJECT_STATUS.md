# MuvFwd — Project Status

Last verified: 2026-12-10
Branch: `main` | HEAD: `f2073c5` (Harden ATS connector HTTP reliability)
Remote: `origin` (GitHub) | Working tree: Priority 3 source-coverage changes are uncommitted; `opencode.jsonc` and `scrapers/` remain untracked

## 1. Project overview

MuvFwd is a technology-focused job discovery platform. It collects public job listings from employer ATS boards, validates and normalizes them, tracks listing lifecycle, classifies technical relevance, and publishes a static public feed that can be browsed without an account.

**Stack:** React 19 + Vite 8 + TypeScript 5.9 (frontend), Node.js 24 (ingestion), Supabase (auth/data), React Router 7, GitHub Actions (scheduled refresh), Vercel Analytics.

**Core requirements:**
- Aggregate public listings from supported ATS sources using existing connectors.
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
| Priority 3 — Source coverage expansion | Uncommitted | Added five verified boards through the existing registry and connectors: Affirm, Reddit, and Robinhood (Greenhouse); Sierra and Supabase (Ashby). |

**Current verification (run 2026-12-10):**
- `npm test` — 56 passed, 0 failed.
- `npm run check` — all three TypeScript configurations pass.
- Live read-only check across all 10 configured boards: 1,927 raw listings, 0 quality rejects, 0 duplicates, 1,381 relevant/review listings.
- HEAD is still the Priority 2 HTTP-reliability commit; the Priority 3 changes are uncommitted.

Priority labels were confirmed by the Founder on 2026-12-10; they are not encoded in the repository.

## 3. Current architecture

**Python collection (`scrapers/`)** — currently **not implemented**: every file is zero bytes (`discover.py`, `enrich.py`, `sources.py`, `run.py`, `companies.json`, `requirements.txt`, tests). The directory is untracked. No executable Python collection code or verifiable responsibility exists in the repository yet.

**TypeScript ingestion** — `src/pipeline/runIngestion.ts` owns orchestration, and `src/pipeline/sourceConfig.ts` owns the validated source registry:
- 10 boards — GitLab, Oscar Health, Affirm, Reddit, and Robinhood (Greenhouse); Palantir (Lever); Ramp, Notion, Sierra, and Supabase (Ashby).
- Board identity, output file, and fetcher are derived from one `{source, boardToken, name}` definition; startup validation checks uniqueness, naming, and connector support.
- Connectors: `src/connectors/{greenhouse,lever,ashby}.ts`, all using `http.ts`.
- Quality validation and lifecycle reconciliation.
- Atomic writes to `output/all-jobs.json` and `state/job-lifecycle.json`.

**Validation** — `src/utils/jobQuality.ts` requires stable IDs, company/title, HTTP(S) URLs with no embedded credentials, valid dates/salary/location shapes, and detects duplicates by `source:sourceBoardId:externalId`.

**Lifecycle** — `src/utils/jobLifecycle.ts`: `active` → `missing` after absence from a successful board refresh; retirement requires **both** 3 consecutive misses **and** 14 elapsed days. Failed board refreshes do not increment misses. Re-observed listings reactivate.

**Relevance** — `src/utils/jobRelevance.ts` classifies 14 career areas, excludes clearly non-technical roles, and labels records `relevant`, `review`, or `excluded`. Publishing includes `relevant` and `review` only.

**Publishing** — `src/pipeline/publishJobs.ts` re-validates `output/all-jobs.json`, re-applies classification, writes `public/jobs.json` atomically, and blocks zero-job or suspicious >50% feed reductions.

**Frontend** — `src/App.tsx` is the public discovery page; `src/AppRouter.tsx` protects `/app` (job seeker), employer routes, and `/admin`. Saving jobs is not implemented; the save dialog explicitly says it is unavailable and browsing remains account-free.

**Current data:** The published `public/jobs.json` still reflects the pre-expansion five-board refresh: 791 listings (610 relevant, 181 review; 269 Greenhouse, 242 Lever, 280 Ashby). Lifecycle state still has 1,087 pre-expansion records. The next scheduled refresh will add the five new boards; the live read-only check projected 1,381 publishable listings across all 10 boards.

## 4. Security requirements

- **Untrusted external content:** ATS responses, job descriptions, source/application URLs, and stored profile values are untrusted.
- **URL safety:** only HTTP(S); reject `javascript:`, `data:`, relative/protocol-relative URLs, and embedded credentials before rendering links.
- **HTTP safety:** no redirects, JSON content types only, response-size caps, bounded retries, and no response bodies in error messages.
- **Credential protection:** Supabase configuration comes from ignored `.env*` files; secrets must never be committed, logged, or placed in job data. `.env.local` is ignored by Git.
- **QA boundary:** QA/Security verifies independently and does not modify source, tests, configuration, dependencies, or Git history.
- **Publishing authority:** deployment, commits, pushes, and production changes remain Founder-approved. The scheduled workflow writes only refreshed job data and lifecycle state.

## 5. Important product decisions

- **No-login browsing:** the public feed and job application links work without an account.
- **Accounts only for saved jobs:** accounts should not gate discovery. *Current state:* saving jobs is not implemented; accounts currently support job-seeker profiles, employer onboarding, and admin.
- **Technology-focused coverage:** prioritize technical career areas and exclude unrelated occupations.
- **Avoid unnecessary UI scope:** extend the existing discovery, filtering, and publishing flow rather than adding unrelated screens.

## 6. Upcoming priorities

**Priority 3 — Improve source coverage using the existing architecture** — implemented, pending commit
- Added five verified employer boards: Affirm, Reddit, Robinhood (Greenhouse) and Sierra, Supabase (Ashby).
- The registry now lives in `src/pipeline/sourceConfig.ts`; `runIngestion.ts` validates it before starting network work.
- Workable, Personio, and Teamtailor remain deferred: `JobSource` lists them, but no connectors exist yet, so adding them is a larger follow-on tranche rather than a configuration-only change.

**Subsequent milestone — Integrate the Python scraper into the ingestion pipeline**
- Replace/augment collection with the Python scraper while keeping TypeScript as the validation, lifecycle, relevance, and publishing authority.
- Required before implementation: actual scraper source, defined output schema, deduplication strategy, and tests for the handoff.

## 7. Outstanding items

- **Python scraper source is missing:** `scrapers/` contains only zero-byte placeholder files and is untracked. Obtain or provide the real source and `requirements.txt`.
- **Integration contract undefined:** decide whether Python owns discovery only or also enrichment, and how its output maps to `Job`/`sourceBoardId`.
- **Saved jobs:** product decision exists, but the feature is not implemented; the current save button opens an "unavailable" dialog.
- **Project documentation:** `README.md` and `docs/product-principles.md` are empty; there is no `AGENTS.md`. This document is the current reference.
- **Untracked local files:** `opencode.jsonc` and `scrapers/` are outside Git.

## 8. Verification commands

```sh
npm test
npm run check
npm run build
```

The scheduled workflow (`.github/workflows/refresh-jobs.yml`) runs `npm ci`, `npm run check`, `npm test`, `npm run ingest:build`, ingestion, publishing, and the production build four times daily.
