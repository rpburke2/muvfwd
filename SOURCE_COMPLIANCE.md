# Source compliance

MuvFwd may only collect and publish a job source after its published terms have
been read and recorded here. The machine-readable record is
[`config/source-compliance.json`](config/source-compliance.json); this document
explains the policy and the review process behind it.

## Policy

- **Default deny.** A source with no entry in the registry is unreviewed and is
  rejected everywhere. Adding a working connector does not grant permission.
- **Three statuses.** `approved` means collection and publication are permitted,
  subject to any recorded requirement. `prohibited` means the source's terms
  forbid this use. `unresolved` means permission has not been established.
- **Attribution is never permission.** A credit requirement is recorded and
  implemented, but it does not cure a prohibition. Remotive is the example: its
  terms require attribution *and* forbid submitting its jobs to third-party
  sites, so it was removed.
- **Conditional attribution only.** A visible source credit is rendered only for
  feeds whose terms explicitly require it. Direct employer ATS boards
  (Greenhouse, Lever, Ashby) get no blanket provider label.

## Enforcement points

The same registry is read by both pipelines, so permission cannot drift between
collection and publication:

1. `scrapers/run.py:select_boards` skips any board that is not `approved` before
   credentials, scheduling, or network work. A prohibited board is never
   fetched, even if its fetcher still exists.
2. `scrapers/run.py:load_companies` and `load_shadow_candidates` reject an ATS
   provider that is not `approved`, so a new employer board or a discovered
   candidate cannot be activated through a working connector alone.
3. `src/pipeline/sourceConfig.ts:validateSourceRegistry` rejects every native or
   artifact board whose source is prohibited, unresolved, or unreviewed.
4. `src/pipeline/collectionArtifact.ts:buildArtifactSourceConfigs` drops
   non-approved sources at the artifact trust boundary, so a stale or hand-edited
   artifact cannot reintroduce one.
5. `src/pipeline/publishJobs.ts` filters prohibited and unresolved sources out of
   the public feed and fails closed if any published record has no review.

Human approval is still required to add a new employer board to
`scrapers/companies.json`; the registry only proves that the ATS provider itself
is permitted.

**Manual discovery is not collection.** `scrapers/ats_discovery.py` may probe a
provider's public endpoint to identify which ATS an employer uses. That tool
never writes `companies.json`, never activates a board, and writes only a
research artifact; `load_shadow_candidates` then rejects any candidate whose ATS
provider is not approved. Discovery output never feeds `output/all-jobs.json`,
`state/job-lifecycle.json`, or `public/jobs.json`. Approval and a human decision
are still required before a discovered board can collect or publish anything.

## Review process

To review a new source, or to re-review an existing one:

1. Open the provider's API/RSS documentation and its terms of service. Record
   both URLs, not just the API page.
2. Quote the exact clause that permits or prohibits third-party collection and
   republication. Note the date reviewed.
3. Decide `approved`, `prohibited`, or `unresolved`. Silence is not permission:
   if no clause addresses third-party use, the status is `unresolved` and the
   source stays inactive.
4. If approved, record whether attribution is required and the exact label, and
   record how the listing and application links must behave.
5. Add the entry to `config/source-compliance.json` and, if it is a feed with an
   attribution requirement, mirror it in `src/utils/sourceAttribution.ts`. The
   test suite checks that the two stay consistent.
6. Keep the source inactive until the entry is reviewed and merged. Run
   `npm test` and `python -m unittest discover -s scrapers/tests` before
   enabling it.

Re-review is required when a provider's terms change, before adding a new
connector, and at least annually. A source whose terms become unclear must be
downgraded to `unresolved` (and therefore stop collecting and publishing) until
the question is resolved.

## Current matrix

| Source | Status | Terms / evidence | Requirement | Decision |
| --- | --- | --- | --- | --- |
| greenhouse | approved | `https://developers.greenhouse.io/job-board.html` — public JSON for published jobs; no attribution or republication restriction | Use `absolute_url` | Retain (18 employer boards) |
| lever | approved | `https://github.com/lever/postings-api` — "These jobs may be scraped by third parties." | Use `applyUrl`, fall back to `hostedUrl` | Retain (Palantir) |
| ashby | approved | `https://developers.ashbyhq.com/docs/public-job-posting-api` — public postings API; no attribution restriction | Use `jobUrl` / `applyUrl` | Retain (7 employer boards) |
| remoteok | approved | `https://remoteok.com/api` — "Please link back (with follow, and without nofollow!) to the URL on Remote OK and mention Remote OK as a source." | Visible "Source: Remote OK" link, follow link | Retain |
| weworkremotely | approved | `https://weworkremotely.com/remote-job-rss-feed` — "all we ask is that you attribute the links back to We Work Remotely" | Visible "Source: We Work Remotely" link | Retain |
| jobicy | approved | `https://jobicy.com/api` notice — "ensure Jobicy is clearly credited with a direct link to the source, and all application buttons redirect to the original job URL" | Visible "Source: Jobicy" link; Apply uses the Jobicy URL | Retain |
| himalayas | approved | `https://himalayas.app/terms#api` — may display jobs on operator's own site; "Use the `applicationLink` for every Apply button, unchanged." "Show a visible link to the job on Himalayas or to himalayas.app as the source." | Visible "Source: Himalayas" link; Apply uses `applicationLink` unchanged; no onward syndication | Retain |
| remotive | **prohibited** | `https://remotive.com/api-documentation` — "Please do not submit Remotive jobs to third Party websites, including but not limited to: Jooble, Neuvoo, Google Jobs, LinkedIn Jobs." | Not curable by attribution | **Removed 2026-12-15** |
| workable | unresolved | Not reviewed; connector inactive | — | Do not collect |
| personio | unresolved | Not reviewed; connector inactive | — | Do not collect |
| teamtailor | unresolved | Not reviewed; connector inactive | — | Do not collect |
| recruitee | unresolved | Not reviewed; connector inactive | — | Do not collect |
| smartrecruiters | unresolved | Not reviewed; connector inactive | — | Do not collect |
| adzuna | unresolved | Optional feed, inactive without credentials; API terms not reviewed in this cycle | — | Do not collect |
| usajobs | unresolved | Optional feed, inactive without credentials; API terms not reviewed in this cycle | — | Do not collect |

Active after the Remotive removal: **30 sources** — 26 direct employer boards
(18 Greenhouse, 1 Lever, 7 Ashby) and 4 public feeds (Remote OK, We Work
Remotely, Jobicy, Himalayas).

## Remotive removal record

Before this change, Remotive was both collected and published. Its legal notice
requires a link back and a mention, but also states:

> Please do not submit Remotive jobs to third Party websites, including but not
> limited to: Jooble, Neuvoo, Google Jobs, LinkedIn Jobs.

Attribution therefore cannot make republication permissible. On Founder
authorization (2026-12-15):

- the Remotive board registration was removed from `BOARDS` in
  `scrapers/sources.py`, so it is no longer fetched (the fetcher is kept for
  reference only and is unreachable from `BOARDS`);
- `config/source-compliance.json` records `remotive` as `prohibited`, so the
  collector, registry validation, artifact import, and publishing all reject it;
- existing Remotive records in `output/all-jobs.json` and
  `state/job-lifecycle.json` are kept as internal history but are never
  published, and no listing is retired merely because its source was removed;
- the next publication removes the four Remotive listings from
  `public/jobs.json`.

Re-enabling Remotive requires a new review that establishes permission to
republish. A working fetcher is not sufficient, and the compliance registry is
checked before any fetch.
