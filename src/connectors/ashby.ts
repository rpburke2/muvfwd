
import type {
  Job,
  EmploymentType,
  WorkplaceType,
} from "../types/job.js";

interface AshbySalary {
  min?: number;
  max?: number;
  currency?: string;
  interval?: string;
}

interface AshbyPosting {
  id: string;
  title: string;
  jobUrl: string;
  applyUrl: string;
  location?: unknown;
  secondaryLocations?: unknown;
  department?: unknown;
  employmentType?: unknown;
  workplaceType?: unknown;
  isRemote?: unknown;
  publishedAt?: unknown;
  isListed?: unknown;
  descriptionPlain?: unknown;
  compensation?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function getOptionalString(value: unknown): string | undefined {
  return isNonEmptyString(value) ? value.trim() : undefined;
}

function isValidAshbyUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;

  try {
    const url = new URL(value.trim());

    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function isAshbyPosting(value: unknown): value is AshbyPosting {
  if (!isRecord(value)) return false;

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.title) &&
    isValidAshbyUrl(value.jobUrl) &&
    isValidAshbyUrl(value.applyUrl)
  );
}

function normalizeWorkplaceType(
  value: unknown,
  isRemote: unknown
): WorkplaceType {
  const normalized =
    typeof value === "string"
      ? value.toLowerCase().trim()
      : "";

  if (normalized === "remote") return "remote";
  if (normalized === "hybrid") return "hybrid";

  if (
    normalized === "onsite" ||
    normalized === "on-site" ||
    normalized === "on_site"
  ) {
    return "onsite";
  }

  // Ashby's explicit remote flag is a useful fallback.
  if (isRemote === true) return "remote";

  return "unknown";
}

function normalizeEmploymentType(
  value: unknown
): EmploymentType {
  const normalized =
    typeof value === "string"
      ? value.toLowerCase().replace(/[\s_-]/g, "")
      : "";

  if (normalized === "fulltime") return "full-time";
  if (normalized === "parttime") return "part-time";
  if (normalized === "contract") return "contract";

  if (
    normalized === "internship" ||
    normalized === "intern"
  ) {
    return "internship";
  }

  if (normalized === "temporary" || normalized === "temp") {
    return "temporary";
  }

  return "unknown";
}

function normalizeLocations(posting: AshbyPosting): {
  location: string;
  locations: string[];
} {
  const location = getOptionalString(posting.location) ?? "";

  const secondaryLocations = Array.isArray(
    posting.secondaryLocations
  )
    ? posting.secondaryLocations.flatMap((entry) => {
        if (!isRecord(entry)) return [];

        const secondaryLocation = getOptionalString(entry.location);

        return secondaryLocation ? [secondaryLocation] : [];
      })
    : [];

  const candidates = [
    ...location.split(";"),
    ...secondaryLocations.flatMap((entry) => entry.split(";")),
  ];

  const seen = new Set<string>();
  const locations: string[] = [];

  for (const candidate of candidates) {
    const trimmed = candidate.trim();

    if (!trimmed) continue;

    const key = trimmed.toLowerCase();

    if (seen.has(key)) continue;

    seen.add(key);
    locations.push(trimmed);
  }

  return {
    location,
    locations,
  };
}

function normalizeSalary(
  value: unknown
): AshbySalary | undefined {
  if (!isRecord(value)) return undefined;

  if (!Array.isArray(value.summaryComponents)) {
    return undefined;
  }

  const salaryComponent = value.summaryComponents.find(
    (component) =>
      isRecord(component) &&
      typeof component.compensationType === "string" &&
      component.compensationType.toLowerCase().trim() === "salary"
  );

  if (!isRecord(salaryComponent)) return undefined;

  const rawMin = salaryComponent.minValue;
  const rawMax = salaryComponent.maxValue;

  const min =
    typeof rawMin === "number" &&
    Number.isFinite(rawMin) &&
    rawMin >= 0
      ? rawMin
      : undefined;

  const max =
    typeof rawMax === "number" &&
    Number.isFinite(rawMax) &&
    rawMax >= 0
      ? rawMax
      : undefined;

  // Do not retain a malformed or contradictory salary range.
  if (
    (rawMin != null && min === undefined) ||
    (rawMax != null && max === undefined) ||
    (
      min !== undefined &&
      max !== undefined &&
      min > max
    )
  ) {
    return undefined;
  }

  const rawCurrency = salaryComponent.currencyCode;
  const currency =
    typeof rawCurrency === "string" &&
    /^[A-Za-z]{3}$/.test(rawCurrency.trim())
      ? rawCurrency.trim().toUpperCase()
      : undefined;

  const interval = getOptionalString(
    salaryComponent.interval
  );

  if (
    min === undefined &&
    max === undefined &&
    currency === undefined &&
    interval === undefined
  ) {
    return undefined;
  }

  return {
    min,
    max,
    currency,
    interval,
  };
}

function normalizeAshbyJob(
  posting: AshbyPosting,
  company: string,
  firstSeenAt: string
): Job {
  const { location, locations } = normalizeLocations(posting);

  const salary = normalizeSalary(posting.compensation);

  return {
    id: `ashby-${posting.id.trim()}`,
    externalId: posting.id.trim(),

    company: company.trim(),
    title: posting.title.trim(),

    // Use the plain-text field, never descriptionHtml.
    description: getOptionalString(posting.descriptionPlain) ?? "",

    location,
    locations,

    workplaceType: normalizeWorkplaceType(
      posting.workplaceType,
      posting.isRemote
    ),

    department: getOptionalString(posting.department),

    employmentType: normalizeEmploymentType(
      posting.employmentType
    ),

    salaryMin: salary?.min,
    salaryMax: salary?.max,
    salaryCurrency: salary?.currency,
    salaryInterval: salary?.interval,

    postedAt: getOptionalString(posting.publishedAt),

    firstSeenAt,
    lastVerifiedAt: firstSeenAt,

    source: "ashby",

    sourceUrl: posting.jobUrl.trim(),
    originalUrl: posting.jobUrl.trim(),
    applicationUrl: posting.applyUrl.trim(),
  };
}

export async function fetchAshbyJobs(
  companySlug: string,
  companyName: string
): Promise<Job[]> {
  if (!/^[a-zA-Z0-9_-]+$/.test(companySlug)) {
    throw new Error("Invalid Ashby company slug.");
  }

  if (!isNonEmptyString(companyName)) {
    throw new Error("A valid company name is required.");
  }

  const url =
    `https://api.ashbyhq.com/posting-api/job-board/` +
    `${encodeURIComponent(companySlug)}?includeCompensation=true`;

  let response: Response;

  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      redirect: "error",
      headers: {
        Accept: "application/json",
      },
    });
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(
        `Ashby request timed out for "${companySlug}".`
      );
    }

    throw new Error(
      `Unable to reach Ashby for "${companySlug}".`
    );
  }

  if (!response.ok) {
    throw new Error(
      `Ashby request failed for "${companySlug}": ` +
      `${response.status} ${response.statusText}`
    );
  }

  let data: unknown;

  try {
    data = await response.json();
  } catch {
    throw new Error(
      `Ashby returned invalid JSON for "${companySlug}".`
    );
  }

  if (!isRecord(data) || !Array.isArray(data.jobs)) {
    throw new Error(
      `Unexpected Ashby response for "${companySlug}".`
    );
  }

  const postings: AshbyPosting[] = [];

  for (let index = 0; index < data.jobs.length; index += 1) {
    const posting = data.jobs[index];

    if (!isAshbyPosting(posting)) {
      throw new Error(
        `Invalid Ashby posting at index ${index} ` +
        `for "${companySlug}". Ingestion stopped to prevent ` +
        `incomplete data from being saved.`
      );
    }

    postings.push(posting);
  }

  // Only include postings explicitly marked as listed.
  const listedPostings = postings.filter(
    (posting) => posting.isListed === true
  );

  const firstSeenAt = new Date().toISOString();

  return listedPostings.map((posting) =>
    normalizeAshbyJob(posting, companyName, firstSeenAt)
  );
}
