-- MuvFwd ingest schema. Run this once in the Supabase SQL editor.
-- It creates NEW tables (companies, jobs_ingest-style "jobs"). If you already have a `jobs`
-- table for your own scraper, change the name below (find/replace "jobs" -> "ingested_jobs")
-- or tell me its columns and I'll map it.

create table if not exists companies (
  id bigint generated always as identity primary key,
  name text not null unique,
  ats text check (ats in ('greenhouse','lever','ashby','workable','recruitee','smartrecruiters')),
  slug text,
  active boolean not null default true,
  needs_review boolean not null default false,   -- found by discover.py, waiting for your OK
  discovered_via text,
  fail_count int not null default 0,
  last_job_count int not null default 0,
  last_ok_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  url text not null unique,
  title text not null,
  company text not null,
  location text,
  work_mode text check (work_mode in ('remote','hybrid')),   -- null = not stated
  category text not null,
  seniority text not null default 'mid',
  skills text[] not null default '{}',
  salary_min integer,            -- USD per year, when the posting states a range
  salary_max integer,
  description text,              -- first 3000 characters, plain text
  source text not null,          -- Greenhouse, Remotive, Adzuna...
  origin text not null,          -- which fetch produced it (e.g. greenhouse:figma)
  full_coverage boolean not null,-- true = we see the company's whole board, so missing = closed
  source_rank smallint not null, -- 1 company board, 2 job board, 3 aggregator
  dedupe_key text not null,
  posted_at timestamptz,         -- only when the source gives a real posting date
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  is_active boolean not null default true,
  is_primary boolean not null default true,   -- best copy when several sources list the same job
  sort_at timestamptz generated always as (coalesce(posted_at, first_seen_at)) stored,
  fts tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(company, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(category, '')), 'C') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'D')
  ) stored
);

create index if not exists jobs_fts_idx on jobs using gin (fts);
create index if not exists jobs_skills_idx on jobs using gin (skills);
create index if not exists jobs_recent_idx on jobs (sort_at desc) where is_active and is_primary;
create index if not exists jobs_category_idx on jobs (category) where is_active and is_primary;
create index if not exists jobs_dedupe_idx on jobs (dedupe_key);
create index if not exists jobs_origin_idx on jobs (origin);

-- Row level security: visitors (anon key) can read live jobs only. Writes use the service key.
alter table jobs enable row level security;
alter table companies enable row level security;
drop policy if exists "public read live jobs" on jobs;
create policy "public read live jobs" on jobs for select to anon, authenticated
  using (is_active and is_primary);

-- Called at the end of every ingest run. Closes jobs that vanished and picks the best copy
-- of jobs listed by several sources.
create or replace function maintain_jobs(run_start timestamptz, ok_origins text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare closed_full int; closed_partial int; regrouped int;
begin
  -- Company boards we fetched successfully this run: anything not seen is closed.
  update jobs set is_active = false
   where is_active and full_coverage and origin = any(ok_origins) and last_seen_at < run_start;
  get diagnostics closed_full = row_count;

  -- Feeds that only show a window of recent jobs: close what hasn't appeared for 14 days.
  update jobs set is_active = false
   where is_active and not full_coverage and last_seen_at < now() - interval '14 days';
  get diagnostics closed_partial = row_count;

  with ranked as (
    select id, row_number() over (
             partition by dedupe_key order by source_rank, sort_at desc, id) as rn
      from jobs where is_active)
  update jobs j set is_primary = (r.rn = 1)
    from ranked r
   where j.id = r.id and j.is_primary is distinct from (r.rn = 1);
  get diagnostics regrouped = row_count;

  return jsonb_build_object('closed_full', closed_full, 'closed_partial', closed_partial,
                            'regrouped', regrouped);
end $$;
revoke all on function maintain_jobs(timestamptz, text[]) from public, anon, authenticated;

-- Ranked search for the site: select * from search_jobs('react developer', 'software', ...)
create or replace function search_jobs(
  q text default null, p_category text default null, p_seniority text default null,
  p_work_mode text default null, p_skills text[] default null, p_min_salary int default null,
  p_limit int default 20, p_offset int default 0)
returns table (id uuid, url text, title text, company text, location text, work_mode text,
               category text, seniority text, skills text[], salary_min int, salary_max int,
               source text, posted_at timestamptz, first_seen_at timestamptz, rank real)
language sql stable as $$
  with query as (
    select case when btrim(coalesce(q, '')) = '' then null
                else websearch_to_tsquery('english', q) end as tsq)
  select s.id, s.url, s.title, s.company, s.location, s.work_mode, s.category, s.seniority,
         s.skills, s.salary_min, s.salary_max, s.source, s.posted_at, s.first_seen_at, s.rank
  from (
    select j.*, (case when query.tsq is null then 0 else ts_rank_cd(j.fts, query.tsq) end)::real as rank
      from jobs j cross join query
     where j.is_active and j.is_primary
       and (query.tsq is null or j.fts @@ query.tsq)
       and (p_category is null or j.category = p_category)
       and (p_seniority is null or j.seniority = p_seniority)
       and (p_work_mode is null or j.work_mode = p_work_mode)
       and (p_skills is null or j.skills @> p_skills)
       and (p_min_salary is null or coalesce(j.salary_max, j.salary_min) >= p_min_salary)
  ) s
  order by s.rank desc, s.sort_at desc
  limit least(p_limit, 100) offset p_offset
$$;
