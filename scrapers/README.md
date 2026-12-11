# MuvFwd standalone Python collector — Batch 1

The Python collector fetches public job listings and writes a versioned JSON
artifact. It does **not** write to Supabase, apply `schema.sql`, filter jobs for
technical relevance, or publish a feed. The existing TypeScript pipeline remains
the authority for validation, identity, lifecycle, relevance, and publishing.

## Setup

```sh
python -m pip install -r requirements.txt
```

## Collect

Run from this directory:

```sh
python run.py
```

By default this collects every configured source that has the credentials it
needs and writes the repository-root file:

```text
output/collection-artifact.json
```

`store.py` and `schema.sql` are retained only as historical artifacts from the
earlier Supabase experiment. No collector module imports `store.py`, runs
`schema.sql`, or calls its lifecycle RPC. They are not part of the Batch 1
workflow and must not be used by the collector or the TypeScript integration.

Adzuna and USAJobs are skipped when their environment variables are absent, so
the basic collector runs without either credential:

```sh
ADZUNA_APP_ID=...          # optional
ADZUNA_APP_KEY=...         # optional
USAJOBS_API_KEY=...        # optional
USAJOBS_EMAIL=...          # optional
```

Useful options:

```sh
python run.py --dry-run
python run.py --only remotive,jobicy
python run.py --only companies
python run.py --scheduled
python run.py --limit-companies 3
python run.py --output path/to/collection.json
```

## Artifact contract

`collection-artifact.json` uses `schemaVersion: 1` and
`artifactType: "collection"`. It contains:

- `collector` — collector name and version.
- timestamps — run start, run finish, and generation time.
- `sourceResults` — one entry per attempted, skipped, empty, partial, failed, or
  successful source. Each entry records its source, board ID/name, status,
  timestamps, counts, errors, and warnings.
- `jobs` — every provider job that has a stable provider external ID, plus
  source/board identity, URLs, description, location, workplace data, salary
  data, and the provider's raw metadata.

Statuses are `success`, `empty`, `partial`, `failed`, and `skipped`. A failed or
incomplete source is never reported as a successful empty result. Writes are
atomic: the previous artifact remains intact if a write fails.

`fullCoverage` is only `true` when a company board completed and every expected
posting was read; an explicitly empty board counts as complete. A partial or
failed result can still carry the jobs it did collect. Job boards and
aggregators (Himalayas, USAJobs, Adzuna) are deliberately sampled per run and
always report `fullCoverage: false`, so the TypeScript pipeline must never use
their absence of a job to close a listing. `run.py` exits with status 1 when any
source failed or was partial, so CI can tell an incomplete run from a clean one.

## Discover candidates

Discovery reads the local collection artifact rather than querying Supabase:

```sh
python discover.py
```

It writes `output/discovery-candidates.json` (with
`artifactType: "discovery-candidates"`) for manual review. Candidates are never
activated automatically. `discover.py` exits with status 1 when any candidate
resolution errored.

## Tests

Offline tests do not make network requests:

```sh
python -m unittest discover -s scrapers/tests -v
```

From this directory:

```sh
python -m unittest discover -s tests -v
```
