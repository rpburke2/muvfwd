
import type {
  Job,
  EmploymentType,
  WorkplaceType,
} from "../types/job.js";

interface LeverCategories {
  commitment?: string;
  department?: string;
  location?: string;
  team?: string;
  allLocations?: string[];
}

interface LeverSalaryRange {
  min?: number;
  max?: number;
  currency?: string;
  interval?: string;
}

interface LeverPosting {
  id: string;
  text: string;
  createdAt?: number;
  categories?: unknown;
  descriptionPlain?: string;
  additionalPlain?: string;
  workplaceType?: string;
  salaryRange?: unknown;
  hostedUrl: string;
  applyUrl: string;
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

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isValidLeverUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      (
        url.hostname === "lever.co" ||
        url.hostname.endsWith(".lever.co")
      ) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function isLeverPosting(value: unknown): value is LeverPosting {
  if (!isRecord(value)) return false;

  const validCreatedAt =
    value.createdAt === undefined ||
    (
      typeof value.createdAt === "number" &&
      Number.isFinite(value.createdAt)
    );

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.text) &&
    isValidLeverUrl(value.hostedUrl) &&
    isValidLeverUrl(value.applyUrl) &&
    validCreatedAt &&
    isOptionalString(value.descriptionPlain) &&
    isOptionalString(value.additionalPlain) &&
    isOptionalString(value.workplaceType)
  );
}

function normalizeCategories(value: unknown): LeverCategories {
  if (!isRecord(value)) return {};

  const categories: LeverCategories = {};

  if (typeof value.commitment === "string") {
    categories.commitment = value.commitment;
  }

  if (typeof value.department === "string") {
    categories.department = value.department;
  }

  if (typeof value.location === "string") {
    categories.location = value.location;
  }

  if (typeof value.team === "string") {
    categories.team = value.team;
  }

  if (Array.isArray(value.allLocations)) {
    categories.allLocations = value.allLocations.filter(
      (location): location is string =>
        typeof location === "string"
    );
  }

  return categories;
}

function normalizeSalaryRange(
  value: unknown
): LeverSalaryRange | undefined {
  if (!isRecord(value)) return undefined;

  const min =
    typeof value.min === "number" &&
    Number.isFinite(value.min)
      ? value.min
      : undefined;

  const max =
    typeof value.max === "number" &&
    Number.isFinite(value.max)
      ? value.max
      : undefined;

  const currency =
    typeof value.currency === "string"
      ? value.currency.trim()
      : undefined;

  const interval =
    typeof value.interval === "string"
      ? value.interval.trim()
      : undefined;

  if (
    (value.min !== undefined && min === undefined) ||
    (value.max !== undefined && max === undefined) ||
    (value.currency !== undefined && currency === undefined) ||
    (value.interval !== undefined && interval === undefined)
  ) {
    return undefined;
  }

  if (
    (min !== undefined && min < 0) ||
    (max !== undefined && max < 0) ||
    (
      min !== undefined &&
      max !== undefined &&
      min > max
    ) ||
    (
      currency !== undefined &&
      currency.length > 0 &&
      !/^[A-Za-z]{3}$/.test(currency)
    )
  ) {
    return undefined;
  }

  return {
    min,
    max,
    currency: currency || undefined,
    interval: interval || undefined,
  };
}

function normalizeWorkplaceType(
  value?: string
): WorkplaceType {
  const normalized = value?.toLowerCase().trim();

  if (normalized === "remote") return "remote";
  if (normalized === "hybrid") return "hybrid";

  if (
    normalized === "onsite" ||
    normalized === "on-site" ||
    normalized === "on_site"
  ) {
    return "onsite";
  }

  return "unknown";
}

function normalizeEmploymentType(
  value?: string
): EmploymentType {
  const normalized = value?.toLowerCase().trim() ?? "";

  if (normalized.includes("intern")) return "internship";
  if (normalized.includes("contract")) return "contract";

  if (
    normalized.includes("part-time") ||
    normalized.includes("part time")
  ) {
    return "part-time";
  }

  if (
    normalized.includes("full-time") ||
    normalized.includes("full time")
  ) {
    return "full-time";
  }

  if (
    normalized.includes("temporary") ||
    normalized.includes("temp")
  ) {
    return "temporary";
  }

  return "unknown";
}

function normalizeDescription(posting: LeverPosting): string {
  const mainDescription =
    posting.descriptionPlain?.trim() ?? "";

  const additionalDescription =
    posting.additionalPlain?.trim() ?? "";

  if (!mainDescription) return additionalDescription;
  if (!additionalDescription) return mainDescription;

  return (
    `${mainDescription}\n\n` +
    `Additional information\n\n` +
    additionalDescription
  );
}


function normalizeLeverJob(
  posting: LeverPosting,
  company: string,
  firstSeenAt: string
): Job {
  const categories = normalizeCategories(posting.categories);

  const location = categories.location?.trim() ?? "";

  // Include both the primary location and all advertised locations.
  // Split semicolon-separated entries before deduplication.
  const locationCandidates = [
    ...(location ? location.split(";") : []),
    ...(categories.allLocations ?? []).flatMap((entry) =>
      entry.split(";")
    ),
  ];

  const seenLocations = new Set<string>();

  const locations = locationCandidates
    .map((entry) => entry.trim())
    .filter((entry) => {
      if (!entry) return false;

      const key = entry.toLowerCase();

      if (seenLocations.has(key)) return false;

      seenLocations.add(key);
      return true;
    });

  const createdAt = posting.createdAt;

  const postedAt =
    createdAt !== undefined &&
    createdAt >= 0 &&
    Number.isFinite(new Date(createdAt).getTime())
      ? new Date(createdAt).toISOString()
      : undefined;

  const salary = normalizeSalaryRange(posting.salaryRange);

  return {
    id: `lever-${posting.id.trim()}`,
    externalId: posting.id.trim(),

    company: company.trim(),
    title: posting.text.trim(),

    description: normalizeDescription(posting),

    location,
    locations,

    workplaceType: normalizeWorkplaceType(
      posting.workplaceType
    ),

    department: categories.department?.trim() || undefined,

    employmentType: normalizeEmploymentType(
      categories.commitment
    ),

    salaryMin: salary?.min,
    salaryMax: salary?.max,
    salaryCurrency: salary?.currency?.toUpperCase(),
    salaryInterval: salary?.interval,

    postedAt,

    firstSeenAt,
    lastVerifiedAt: firstSeenAt,

    source: "lever",

    sourceUrl: posting.hostedUrl.trim(),
    originalUrl: posting.hostedUrl.trim(),
    applicationUrl: posting.applyUrl.trim(),
  };
}


export async function fetchLeverJobs(
  companySlug: string,
  companyName: string
): Promise<Job[]> {
  if (!/^[a-zA-Z0-9_-]+$/.test(companySlug)) {
    throw new Error("Invalid Lever company slug.");
  }

  if (!isNonEmptyString(companyName)) {
    throw new Error("A valid company name is required.");
  }

  const url =
    `https://api.lever.co/v0/postings/` +
    `${encodeURIComponent(companySlug)}?mode=json`;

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
        `Lever request timed out for "${companySlug}".`
      );
    }

    throw new Error(
      `Unable to reach Lever for "${companySlug}".`
    );
  }

  if (!response.ok) {
    throw new Error(
      `Lever request failed for "${companySlug}": ` +
      `${response.status} ${response.statusText}`
    );
  }

  let data: unknown;

  try {
    data = await response.json();
  } catch {
    throw new Error(
      `Lever returned invalid JSON for "${companySlug}".`
    );
  }

  if (!Array.isArray(data)) {
    throw new Error(
      `Unexpected Lever response for "${companySlug}".`
    );
  }

  for (let index = 0; index < data.length; index += 1) {
    if (!isLeverPosting(data[index])) {
      throw new Error(
        `Invalid Lever posting at index ${index} ` +
        `for "${companySlug}". Ingestion stopped to prevent ` +
        `incomplete data from being saved.`
      );
    }
  }

  const firstSeenAt = new Date().toISOString();

  return (data as LeverPosting[]).map((posting) =>
    normalizeLeverJob(posting, companyName, firstSeenAt)
  );
}
