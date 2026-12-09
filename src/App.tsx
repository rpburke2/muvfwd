
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUpRight,
  Bookmark,
  BriefcaseBusiness,
  Check,
  Clock3,
  MapPin,
  Moon,
  Search,
  SlidersHorizontal,
  Sun,
  X,
  CircleUserRound,
  LogIn,
  LogOut,
} from "lucide-react";

import type {
  EmploymentType,
  Job,
  JobSource,
  WorkplaceType,
} from "./types/job.js";

import {
  filterJobsByDefaultFreshness,
  getJobFreshnessForJob,
  type JobFreshness,
} from "./utils/jobFreshness.js";

import "./App.css";

import { Link, useNavigate } from "react-router-dom";

import type { User } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";

type SortOption =
  | "newest"
  | "oldest"
  | "verified"
  | "company"
  | "title";

type AccountType = "job_seeker" | "employer";

const workplaceFilters: { value: WorkplaceType; label: string }[] = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
];

const employmentFilters: { value: EmploymentType; label: string }[] = [
  { value: "full-time", label: "Full-time" },
  { value: "part-time", label: "Part-time" },
  { value: "contract", label: "Contract" },
];

const advancedEmploymentFilters: { value: EmploymentType; label: string }[] = [
  { value: "internship", label: "Internship" },
  { value: "temporary", label: "Temporary" },
];

const sourceFilters: { value: JobSource; label: string }[] = [
  { value: "greenhouse", label: "Greenhouse" },
  { value: "lever", label: "Lever" },
  { value: "ashby", label: "Ashby" },
];

const freshnessFilters: { value: JobFreshness; label: string }[] = [
  { value: "fresh", label: "Fresh (0–30 days)" },
  { value: "recent", label: "Recent (31–60 days)" },
  { value: "older", label: "Older (61–90 days)" },
  { value: "aged", label: "Aged (91–180 days)" },
  { value: "unknown", label: "Date unknown" },
];

const sortOptions: { value: SortOption; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "verified", label: "Recently verified" },
  { value: "company", label: "Company A–Z" },
  { value: "title", label: "Job title A–Z" },
];

function getCompanyInitials(company: string): string {
  return company
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
}

function getCompanyColor(source: Job["source"]): string {
  switch (source) {
    case "greenhouse":
      return "violet";
    case "lever":
      return "dark";
    case "ashby":
      return "blue";
    default:
      return "yellow";
  }
}

function formatWorkplace(value: Job["workplaceType"]): string {
  switch (value) {
    case "remote":
      return "Remote";
    case "hybrid":
      return "Hybrid";
    case "onsite":
      return "On-site";
    default:
      return "Work arrangement not listed";
  }
}

function formatEmployment(value: Job["employmentType"]): string {
  switch (value) {
    case "full-time":
      return "Full-time";
    case "part-time":
      return "Part-time";
    case "contract":
      return "Contract";
    case "internship":
      return "Internship";
    case "temporary":
      return "Temporary";
    default:
      return "Employment type not listed";
  }
}

function formatSalary(job: Job): string {
  if (
    typeof job.salaryMin !== "number" &&
    typeof job.salaryMax !== "number"
  ) {
    return "Compensation not listed";
  }

  const currency = job.salaryCurrency || "USD";

  const formatAmount = (amount: number): string =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
      notation: amount >= 1_000_000 ? "compact" : "standard",
    }).format(amount);

  let salary: string;

  if (
    typeof job.salaryMin === "number" &&
    typeof job.salaryMax === "number"
  ) {
    salary = `${formatAmount(job.salaryMin)} – ${formatAmount(job.salaryMax)}`;
  } else if (typeof job.salaryMin === "number") {
    salary = `From ${formatAmount(job.salaryMin)}`;
  } else {
    salary = `Up to ${formatAmount(job.salaryMax!)}`;
  }

  if (job.salaryInterval) {
    const interval = job.salaryInterval.toLowerCase();

    if (interval.includes("year")) salary += " / year";
    else if (interval.includes("month")) salary += " / month";
    else if (interval.includes("hour")) salary += " / hour";
    else if (interval.includes("week")) salary += " / week";
  }

  return salary;
}

function formatPostedDate(postedAt?: string): string {
  if (!postedAt) return "Date unknown";

  const date = new Date(postedAt);

  if (Number.isNaN(date.getTime())) return "Date unknown";

  return `Posted ${date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;
}

function formatVerifiedDate(lastVerifiedAt: string): string {
  const date = new Date(lastVerifiedAt);

  if (Number.isNaN(date.getTime())) {
    return "Verification date unavailable";
  }

  return `Source checked ${date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;
}

function getValidTimestamp(value?: string): number | null {
  if (!value) return null;

  const timestamp = new Date(value).getTime();

  return Number.isNaN(timestamp) ? null : timestamp;
}

function compareDates(
  dateA: string | undefined,
  dateB: string | undefined,
  direction: "ascending" | "descending"
): number {
  const timestampA = getValidTimestamp(dateA);
  const timestampB = getValidTimestamp(dateB);

  // Dates that are missing or invalid always go last.
  if (timestampA === null && timestampB === null) return 0;
  if (timestampA === null) return 1;
  if (timestampB === null) return -1;

  return direction === "ascending"
    ? timestampA - timestampB
    : timestampB - timestampA;
}

function AccountMenu() {
  const navigate = useNavigate();

  const [user, setUser] = useState<User | null>(null);
  const [accountType, setAccountType] = useState<AccountType | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountTypeError, setAccountTypeError] = useState("");
  const [signOutError, setSignOutError] = useState("");

  // Keep the signed-in state synchronized with Supabase.
  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;

      if (!error) {
        setUser(data.session?.user ?? null);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setAccountType(null);
      setAccountTypeError("");
      setMenuOpen(false);
      setSignOutError("");
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  // Read the immutable account type from the user's profile.
  useEffect(() => {
    let active = true;

    setAccountType(null);
    setAccountTypeError("");

    if (!user) {
      return () => {
        active = false;
      };
    }

    async function loadAccountType() {
      const { data, error } = await supabase
        .from("profiles")
        .select("account_type")
        .eq("id", user!.id)
        .maybeSingle();

      if (!active) return;

      if (error) {
        setAccountTypeError(
          "We couldn't load your account details. Please try again."
        );
        return;
      }

      if (
        data?.account_type === "job_seeker" ||
        data?.account_type === "employer"
      ) {
        setAccountType(data.account_type);
        return;
      }

      setAccountTypeError(
        "Your account type couldn't be verified. Please contact support."
      );
    }

    void loadAccountType();

    return () => {
      active = false;
    };
  }, [user]);

  // Close the dropdown when Escape is pressed.
  useEffect(() => {
    if (!menuOpen) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  async function handleSignOut() {
    setSignOutError("");

    const { error } = await supabase.auth.signOut();

    if (error) {
      setSignOutError("We couldn't sign you out. Please try again.");
      return;
    }

    setMenuOpen(false);
    navigate("/");
  }

  // Signed-out state: show a login icon.
  if (!user) {
    return (
      <Link
        className="icon-button account-icon-button"
        to="/login"
        aria-label="Log in"
        title="Log in"
      >
        <LogIn size={19} />
      </Link>
    );
  }

  // Signed-in state: show a profile icon and account menu.
  return (
    <div className="account-menu-wrap">
      <button
        className={`icon-button account-icon-button ${
          menuOpen ? "account-menu-active" : ""
        }`}
        type="button"
        aria-label="Open account menu"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        onClick={() => setMenuOpen((current) => !current)}
      >
        <CircleUserRound size={20} />
      </button>

      {menuOpen && (
        <div className="account-menu" role="menu">
          <div className="account-menu-header">
            <span className="account-menu-label">SIGNED IN AS</span>
            <span className="account-menu-email">
              {user.email || "Email unavailable"}
            </span>
          </div>

          <div className="account-menu-divider" />

          {accountType === "job_seeker" && (
            <Link
              className="account-menu-link"
              to="/app"
              role="menuitem"
              onClick={() => setMenuOpen(false)}
            >
              <CircleUserRound size={17} />
              Job seeker profile
            </Link>
          )}

          {accountType === "employer" && (
            <Link
              className="account-menu-link"
              to="/employer"
              role="menuitem"
              onClick={() => setMenuOpen(false)}
            >
              <BriefcaseBusiness size={17} />
              Employer dashboard
            </Link>
          )}

          {!accountType && !accountTypeError && (
            <div className="account-menu-link" aria-live="polite">
              Loading account details...
            </div>
          )}

          {accountTypeError && (
            <p className="account-menu-error" role="alert">
              {accountTypeError}
            </p>
          )}

          <div className="account-menu-divider" />

          <button
            className="account-menu-link account-signout"
            type="button"
            role="menuitem"
            onClick={handleSignOut}
          >
            <LogOut size={17} />
            Sign out
          </button>

          {signOutError && (
            <p className="account-menu-error" role="alert">
              {signOutError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return window.localStorage.getItem("muvfwd-theme") === "dark"
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  });

  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("newest");

  const [selectedWorkplaces, setSelectedWorkplaces] = useState<
    WorkplaceType[]
  >([]);

  const [selectedEmployment, setSelectedEmployment] = useState<
    EmploymentType[]
  >([]);

  const [selectedSources, setSelectedSources] = useState<JobSource[]>([]);
  const [selectedFreshness, setSelectedFreshness] = useState<JobFreshness[]>(
    []
  );

  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);

  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadJobs(): Promise<void> {
      try {
        const response = await fetch("/jobs.json", {
          headers: {
            Accept: "application/json",
          },
        });

        if (!response.ok) {
          throw new Error(
            `The job dataset could not be loaded (${response.status}).`
          );
        }

        const data: unknown = await response.json();

        if (!Array.isArray(data)) {
          throw new Error("The job dataset has an unexpected format.");
        }

        if (active) {
          setJobs(data as Job[]);
          setLoadError("");
        }
      } catch (error: unknown) {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Something went wrong while loading jobs."
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadJobs();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!saveModalOpen) return;

    function handleEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setSaveModalOpen(false);
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [saveModalOpen]);

  function toggleWorkplace(value: WorkplaceType): void {
    setSelectedWorkplaces((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function toggleEmployment(value: EmploymentType): void {
    setSelectedEmployment((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function toggleSource(value: JobSource): void {
    setSelectedSources((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function toggleFreshness(value: JobFreshness): void {
    setSelectedFreshness((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }

  function clearFilters(): void {
    setSelectedWorkplaces([]);
    setSelectedEmployment([]);
    setSelectedSources([]);
    setSelectedFreshness([]);
  }

  const activeAdvancedFilterCount =
    selectedEmployment.filter(
      (value) => value === "internship" || value === "temporary"
    ).length +
    selectedSources.length +
    selectedFreshness.length;

  const activeFilterCount =
    selectedWorkplaces.length +
    selectedEmployment.length +
    selectedSources.length +
    selectedFreshness.length;

  const filteredJobs = useMemo(() => {
    const query = search.trim().toLowerCase();
    const eligibleJobs = filterJobsByDefaultFreshness(jobs);

    const results = eligibleJobs.filter((job) => {
      const locationText = [
        job.location,
        ...job.locations,
      ].join(" ");

      // Search only information represented in the listing interface.
      // Full job descriptions are intentionally excluded.
      const searchableText = [
        job.title,
        job.company,
        job.department ?? "",
        locationText,
        formatWorkplace(job.workplaceType),
        formatEmployment(job.employmentType),
      ]
        .join(" ")
        .toLowerCase();

      const matchesSearch =
        !query || searchableText.includes(query);

      const matchesWorkplace =
        selectedWorkplaces.length === 0 ||
        selectedWorkplaces.includes(job.workplaceType);

      const matchesEmployment =
        selectedEmployment.length === 0 ||
        selectedEmployment.includes(job.employmentType);

      const matchesSource =
        selectedSources.length === 0 ||
        selectedSources.includes(job.source);

      const freshness = getJobFreshnessForJob(job);

      const matchesFreshness =
        selectedFreshness.length === 0 ||
        selectedFreshness.includes(freshness.status);

      return (
        matchesSearch &&
        matchesWorkplace &&
        matchesEmployment &&
        matchesSource &&
        matchesFreshness
      );
    });

    return results.sort((a, b) => {
      switch (sortBy) {
        case "newest":
          return compareDates(a.postedAt, b.postedAt, "descending");

        case "oldest":
          return compareDates(a.postedAt, b.postedAt, "ascending");

        case "verified":
          return compareDates(
            a.lastVerifiedAt,
            b.lastVerifiedAt,
            "descending"
          );

        case "company":
          return a.company.localeCompare(b.company, "en", {
            sensitivity: "base",
            numeric: true,
          });

        case "title":
          return a.title.localeCompare(b.title, "en", {
            sensitivity: "base",
            numeric: true,
          });

        default:
          return 0;
      }
    });
  }, [
    jobs,
    search,
    selectedWorkplaces,
    selectedEmployment,
    selectedSources,
    selectedFreshness,
    sortBy,
  ]);

  return (
    <div className="app-shell" data-theme={theme}>
      <header className="site-header">
        <a className="wordmark" href="#" aria-label="MuvFwd home">
          <span className="wordmark-symbol">m</span>
          <span>muvfwd</span>
          <span className="wordmark-period">.</span>
        </a>

        <nav className="main-nav" aria-label="Main navigation">
          <a className="nav-link active" href="#discover">
            Discover
          </a>
          <a className="nav-link" href="#how-it-works">
            How it works
          </a>
          <a className="nav-link" href="#about">
            About
          </a>
        </nav>

        <div className="header-actions">
          <Link className="header-cta" to="/signup/employer">
            POST A JOB <ArrowUpRight size={15} />
          </Link>

          <button
            className="theme-toggle icon-button"
            type="button"
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            onClick={() =>
              setTheme((current) =>
                current === "light" ? "dark" : "light"
              )
            }
          >
            {theme === "light" ? (
              <Moon size={18} />
            ) : (
              <Sun size={18} />
            )}
          </button>

          <AccountMenu />
        </div>
      </header>

      <main>
        <section className="hero-section">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="eyebrow-dot" />
              A BETTER WAY TO FIND WHAT'S NEXT
            </div>

            <h1>
              Your next move
              <br />
              starts <span>somewhere.</span>
            </h1>

            <p className="hero-description">
              The opportunities are out there. We bring them together,
              check the details, and help you find the ones worth your
              time.
            </p>

            <a className="primary-cta" href="#discover">
              MOVE FORWARD <ArrowUpRight size={18} />
            </a>

            <div className="hero-footnote">
              <span className="footnote-check">
                <Check size={13} />
              </span>
              No account needed to start exploring
            </div>
          </div>

          <div
            className="hero-art"
            aria-label="MuvFwd visual brand graphic"
          >
            <div className="art-orbit orbit-one" />
            <div className="art-orbit orbit-two" />
            <div className="art-cross cross-one" />
            <div className="art-cross cross-two" />

            <div className="art-center">
              <span className="art-center-small">THE NEXT</span>
              <span className="art-center-large">
                MOVE<span>.</span>
              </span>
              <ArrowUpRight
                className="art-arrow"
                size={34}
                strokeWidth={1.5}
              />
            </div>

            <div className="art-note note-top">LESS SCROLLING</div>
            <div className="art-note note-bottom">MORE MOVING</div>
            <div className="art-yellow-mark" />
          </div>

          <div className="hero-bottom">
            <span>
              GOOD OPPORTUNITIES SHOULDN'T BE HARD TO FIND.
            </span>
            <a href="#discover">
              EXPLORE OPEN ROLES <ArrowDown size={14} />
            </a>
          </div>
        </section>

        <section className="discovery-section" id="discover">
          <div className="section-heading">
            <div>
              <div className="eyebrow section-eyebrow">
                <span className="eyebrow-dot" />
                THE OPPORTUNITY BOARD
              </div>

              <h2>
                Find your next <span>thing.</span>
              </h2>

              <p>
                A clearer view of what's out there. Start with a search
                or see what's worth a closer look.
              </p>
            </div>

            <div className="listing-count">
              <span className="count-number">
                {loading ? "..." : filteredJobs.length}
              </span>
              <span className="count-label">
                {loading ? "LOADING JOBS" : "OPEN OPPORTUNITIES"}
              </span>
            </div>
          </div>

          <div className="search-panel">
            <div className="search-input-wrap">
              <Search size={19} />
              <input
                type="search"
                placeholder="Job title, company, location, or keyword"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search company names, job titles, locations, and listing details"
              />
            </div>

            <button
              className={`advanced-filter-button ${
                advancedFiltersOpen || activeAdvancedFilterCount > 0
                  ? "selected"
                  : ""
              }`}
              type="button"
              onClick={() =>
                setAdvancedFiltersOpen((current) => !current)
              }
              aria-expanded={advancedFiltersOpen}
              aria-controls="advanced-filters"
            >
              <SlidersHorizontal size={17} />
              Filters
              {activeAdvancedFilterCount > 0 && (
                <span className="advanced-filter-count">
                  {activeAdvancedFilterCount}
                </span>
              )}
            </button>

            <button
              className="search-submit"
              type="button"
              onClick={() =>
                document.getElementById("job-results")?.scrollIntoView({
                  behavior: "smooth",
                  block: "start",
                })
              }
            >
              SEARCH <ArrowUpRight size={16} />
            </button>
          </div>

          <div className="quick-filters" aria-label="Quick job filters">
            <span className="quick-filter-label">WORKPLACE</span>

            {workplaceFilters.map((filter) => (
              <button
                className={`quick-filter ${
                  selectedWorkplaces.includes(filter.value)
                    ? "selected"
                    : ""
                }`}
                key={filter.value}
                type="button"
                aria-pressed={selectedWorkplaces.includes(filter.value)}
                onClick={() => toggleWorkplace(filter.value)}
              >
                {selectedWorkplaces.includes(filter.value) && (
                  <Check size={12} />
                )}
                {filter.label}
              </button>
            ))}

            <span className="quick-filter-separator" />

            <span className="quick-filter-label">EMPLOYMENT</span>

            {employmentFilters.map((filter) => (
              <button
                className={`quick-filter ${
                  selectedEmployment.includes(filter.value)
                    ? "selected"
                    : ""
                }`}
                key={filter.value}
                type="button"
                aria-pressed={selectedEmployment.includes(filter.value)}
                onClick={() => toggleEmployment(filter.value)}
              >
                {selectedEmployment.includes(filter.value) && (
                  <Check size={12} />
                )}
                {filter.label}
              </button>
            ))}
          </div>

          {advancedFiltersOpen && (
            <div className="advanced-filters" id="advanced-filters">
              <div className="advanced-filters-heading">
                <div>
                  <h3>More ways to narrow it down</h3>
                  <p>Combine filters to find more relevant opportunities.</p>
                </div>

                <button
                  className="clear-filters-button"
                  type="button"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              </div>

              <div className="advanced-filter-groups">
                <div className="advanced-filter-group">
                  <h4>Additional employment types</h4>

                  {advancedEmploymentFilters.map((filter) => (
                    <label className="filter-checkbox" key={filter.value}>
                      <input
                        type="checkbox"
                        checked={selectedEmployment.includes(filter.value)}
                        onChange={() => toggleEmployment(filter.value)}
                      />
                      <span>{filter.label}</span>
                    </label>
                  ))}
                </div>

                <div className="advanced-filter-group">
                  <h4>Job source</h4>

                  {sourceFilters.map((filter) => (
                    <label className="filter-checkbox" key={filter.value}>
                      <input
                        type="checkbox"
                        checked={selectedSources.includes(filter.value)}
                        onChange={() => toggleSource(filter.value)}
                      />
                      <span>{filter.label}</span>
                    </label>
                  ))}
                </div>

                <div className="advanced-filter-group freshness-filter-group">
                  <h4>Posting freshness</h4>

                  {freshnessFilters.map((filter) => (
                    <label className="filter-checkbox" key={filter.value}>
                      <input
                        type="checkbox"
                        checked={selectedFreshness.includes(filter.value)}
                        onChange={() => toggleFreshness(filter.value)}
                      />
                      <span>{filter.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="results-toolbar">
            <span>
              SHOWING <strong>{filteredJobs.length}</strong> OPPORTUNITIES
              {activeFilterCount > 0 && (
                <button
                  className="toolbar-clear-button"
                  type="button"
                  onClick={clearFilters}
                >
                  Clear all filters
                </button>
              )}
            </span>

            <label className="sort-control">
              <span className="sr-only">Sort opportunities</span>
              <select
                className="sort-button"
                value={sortBy}
                onChange={(event) =>
                  setSortBy(event.target.value as SortOption)
                }
                aria-label="Sort opportunities"
              >
                {sortOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="job-list" id="job-results">
            {loading && (
              <div className="empty-state" role="status">
                <Clock3 size={24} />
                <h3>Gathering opportunities.</h3>
                <p>Loading the latest available job dataset.</p>
              </div>
            )}

            {!loading && loadError && (
              <div className="empty-state" role="alert">
                <Search size={24} />
                <h3>We couldn't load the job listings.</h3>
                <p>{loadError}</p>
                <button
                  className="filter-button"
                  type="button"
                  onClick={() => window.location.reload()}
                >
                  Try again
                </button>
              </div>
            )}

            {!loading &&
              !loadError &&
              filteredJobs.map((job) => {
                const freshness = getJobFreshnessForJob(job);

                const location =
                  job.location ||
                  job.locations.join(" · ") ||
                  "Location not listed";

                const department =
                  job.department || formatEmployment(job.employmentType);

                return (
                  <article className="job-card" key={job.id}>
                    <div
                      className={`company-mark ${getCompanyColor(job.source)}`}
                      aria-hidden="true"
                    >
                      {getCompanyInitials(job.company)}
                    </div>

                    <div className="job-main">
                      <div className="job-company">
                        {job.company}
                      </div>

                      <h3>{job.title}</h3>

                      <div className="job-meta">
                        <span>
                          <MapPin size={14} />
                          {location}
                        </span>

                        <span>
                          <BriefcaseBusiness size={14} />
                          {formatWorkplace(job.workplaceType)}
                        </span>

                        <span>
                          <Clock3 size={14} />
                          {formatPostedDate(job.postedAt)}
                        </span>
                      </div>

                      <span
                        className={`department-tag freshness-tag freshness-${freshness.status}`}
                      >
                        {freshness.label}
                        {freshness.ageDays !== null
                          ? freshness.ageDays >= 60
                            ? " · 60+ days"
                            : ` · ${freshness.ageDays} days`
                          : ""}
                      </span>

                      <div className="job-verification">
                        {formatVerifiedDate(job.lastVerifiedAt)}
                        {" · "}
                        {job.source.charAt(0).toUpperCase() +
                          job.source.slice(1)}
                      </div>
                    </div>

                    <div className="job-extra">
                      <span className="department-tag">
                        {department}
                      </span>
                      <span className="job-salary">
                        {formatSalary(job)}
                      </span>
                    </div>

                    <div className="job-actions">
                      <button
                        className="save-button"
                        type="button"
                        aria-label="Save job — account required"
                        aria-haspopup="dialog"
                        onClick={() => setSaveModalOpen(true)}
                      >
                        <Bookmark size={18} />
                      </button>

                      <a
                        className="job-open-button"
                        href={job.applicationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Apply for ${job.title} at ${job.company}`}
                      >
                        <ArrowUpRight size={19} />
                      </a>
                    </div>
                  </article>
                );
              })}

            {!loading &&
              !loadError &&
              filteredJobs.length === 0 && (
                <div className="empty-state">
                  <Search size={24} />
                  <h3>No matches just yet.</h3>
                  <p>
                    Try a different search or clear one or more filters.
                  </p>
                  <button
                    className="filter-button"
                    type="button"
                    onClick={() => {
                      setSearch("");
                      clearFilters();
                    }}
                  >
                    Clear search and filters
                  </button>
                </div>
              )}
          </div>

          <p className="demo-disclaimer">
            Listings are collected from public company career sources.
            Availability can change. Always confirm details on the
            employer's application page. Source verification means the
            listing was present when last checked; it does not guarantee
            the role is still accepting applications.
          </p>
        </section>

        <section className="closing-section" id="how-it-works">
          <div className="closing-kicker">
            LESS NOISE. MORE DIRECTION.
          </div>

          <h2>
            Spend less time
            <br />
            searching. More time
            <br />
            <span>moving forward.</span>
          </h2>

          <a className="primary-cta" href="#discover">
            FIND YOUR NEXT MOVE <ArrowUpRight size={18} />
          </a>
        </section>
      </main>

      <footer className="site-footer" id="about">
        <a className="wordmark footer-wordmark" href="#">
          <span className="wordmark-symbol">m</span>
          <span>muvfwd</span>
          <span className="wordmark-period">.</span>
        </a>

        <span>FIND IT. VERIFY IT. MOVE FORWARD.</span>
        <span>© 2026 MUVFWD</span>
      </footer>

      {saveModalOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setSaveModalOpen(false);
            }
          }}
        >
          <section
            className="save-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-modal-title"
            aria-describedby="save-modal-description"
          >
            <button
              className="modal-close-button"
              type="button"
              aria-label="Close dialog"
              onClick={() => setSaveModalOpen(false)}
            >
              <X size={19} />
            </button>

            <div className="modal-icon">
              <Bookmark size={23} />
            </div>

            <div className="modal-eyebrow">KEEP YOUR OPTIONS OPEN</div>

            <h2 id="save-modal-title">Save jobs for later.</h2>

            <p id="save-modal-description">
              You'll need a MuvFwd account to save and keep track of
              job postings. Account sign-up isn't available yet, but
              you can browse opportunities and apply directly without
              an account.
            </p>

            <button
              className="modal-primary-button"
              type="button"
              onClick={() => setSaveModalOpen(false)}
            >
              GOT IT
            </button>
          </section>
        </div>
      )}
    </div>
  );
}

export default App;
