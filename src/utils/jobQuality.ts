
import type {
  Job,
  JobSource,
  EmploymentType,
  WorkplaceType,
} from "../types/job.js";

export interface RejectedJob {
  jobId: string;
  errors: string[];
}

export interface DuplicateJob {
  jobId: string;
  duplicateOf: string;
}

export interface JobWarning {
  jobId: string;
  warnings: string[];
}

export interface JobQualityReport {
  accepted: Job[];
  rejected: RejectedJob[];
  duplicates: DuplicateJob[];
  warnings: JobWarning[];
}

const VALID_SOURCES: JobSource[] = [
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "personio",
  "teamtailor",
  "recruitee",
  "smartrecruiters",
  "remotive",
  "remoteok",
  "weworkremotely",
  "jobicy",
  "himalayas",
  "adzuna",
  "usajobs",
];

const VALID_WORKPLACE_TYPES: WorkplaceType[] = [
  "remote",
  "hybrid",
  "onsite",
  "unknown",
];

const VALID_EMPLOYMENT_TYPES: EmploymentType[] = [
  "full-time",
  "part-time",
  "contract",
  "internship",
  "temporary",
  "unknown",
];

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

function isValidDate(value: unknown): value is string {
  return (
    isNonEmptyString(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function isValidHttpUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;

  try {
    const url = new URL(value.trim());

    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function validateJob(value: unknown): string[] {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return ["Job record must be a valid object."];
  }

  if (!isNonEmptyString(value.id)) {
    errors.push("Missing internal job ID.");
  }

  if (!isNonEmptyString(value.externalId)) {
    errors.push("Missing external job ID.");
  }

  if (
    value.sourceBoardId !== undefined &&
    !isNonEmptyString(value.sourceBoardId)
  ) {
    errors.push("Invalid employer board ID.");
  }

  if (!isNonEmptyString(value.company)) {
    errors.push("Missing company name.");
  }

  if (!isNonEmptyString(value.title)) {
    errors.push("Missing job title.");
  }

  if (!isNonEmptyString(value.applicationUrl)) {
    errors.push("Missing application URL.");
  } else if (!isValidHttpUrl(value.applicationUrl)) {
    errors.push("Application URL must be a valid HTTP or HTTPS URL.");
  }

  if (!isNonEmptyString(value.sourceUrl)) {
    errors.push("Missing source URL.");
  } else if (!isValidHttpUrl(value.sourceUrl)) {
    errors.push("Source URL must be a valid HTTP or HTTPS URL.");
  }

  if (!isNonEmptyString(value.source)) {
    errors.push("Missing job source.");
  } else if (!VALID_SOURCES.includes(value.source as JobSource)) {
    errors.push("Unsupported job source.");
  }

  if (!isValidDate(value.firstSeenAt)) {
    errors.push("Missing or invalid first-seen timestamp.");
  }

  if (!isValidDate(value.lastVerifiedAt)) {
    errors.push("Missing or invalid last-verified timestamp.");
  }

  return errors;
}

function normalizeOptionalDate(
  value: unknown,
  fieldName: string,
  warnings: string[]
): string | undefined {
  if (value === undefined) return undefined;

  if (!isValidDate(value)) {
    warnings.push(`Invalid ${fieldName} removed.`);
    return undefined;
  }

  return value.trim();
}

function normalizeOptionalSalary(
  job: Record<string, unknown>,
  warnings: string[]
): Pick<
  Job,
  "salaryMin" | "salaryMax" | "salaryCurrency" | "salaryInterval"
> {
  const {
    salaryMin,
    salaryMax,
    salaryCurrency,
    salaryInterval,
  } = job;

  const emptySalary = {
    salaryMin: undefined,
    salaryMax: undefined,
    salaryCurrency: undefined,
    salaryInterval: undefined,
  };

  const hasSalary = [
    salaryMin,
    salaryMax,
    salaryCurrency,
    salaryInterval,
  ].some((value) => value !== undefined);

  if (!hasSalary) return emptySalary;

  const validMin =
    salaryMin === undefined ||
    (
      typeof salaryMin === "number" &&
      Number.isFinite(salaryMin) &&
      salaryMin >= 0
    );

  const validMax =
    salaryMax === undefined ||
    (
      typeof salaryMax === "number" &&
      Number.isFinite(salaryMax) &&
      salaryMax >= 0
    );

  const validRange =
    typeof salaryMin !== "number" ||
    typeof salaryMax !== "number" ||
    salaryMin <= salaryMax;

  const validCurrency =
    salaryCurrency === undefined ||
    (
      typeof salaryCurrency === "string" &&
      /^[A-Za-z]{3}$/.test(salaryCurrency.trim())
    );

  const validInterval =
    salaryInterval === undefined ||
    isNonEmptyString(salaryInterval);

  if (
    !validMin ||
    !validMax ||
    !validRange ||
    !validCurrency ||
    !validInterval
  ) {
    warnings.push("Invalid salary information removed.");
    return emptySalary;
  }

  return {
    salaryMin: salaryMin as number | undefined,
    salaryMax: salaryMax as number | undefined,
    salaryCurrency:
      typeof salaryCurrency === "string"
        ? salaryCurrency.trim().toUpperCase()
        : undefined,
    salaryInterval:
      typeof salaryInterval === "string"
        ? salaryInterval.trim()
        : undefined,
  };
}

function normalizeLocations(
  location: string,
  locations: unknown,
  warnings: string[]
): string[] {
  if (locations !== undefined && !Array.isArray(locations)) {
    warnings.push("Invalid locations field replaced with an empty list.");
  }

  const entries: unknown[] = [
    location,
    ...(Array.isArray(locations) ? locations : []),
  ];

  const candidates: string[] = [];

  for (const entry of entries) {
    if (typeof entry !== "string") {
      if (entry !== undefined && entry !== null) {
        warnings.push("Invalid location entry removed.");
      }
      continue;
    }

    candidates.push(...entry.split(";"));
  }

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const candidate of candidates) {
    if (!isNonEmptyString(candidate)) continue;

    const trimmed = candidate.trim();
    const key = trimmed.toLowerCase();

    if (seen.has(key)) continue;

    seen.add(key);
    normalized.push(trimmed);
  }

  return normalized;
}

function normalizeTags(
  tags: unknown,
  warnings: string[]
): string[] | undefined {
  if (tags === undefined) return undefined;

  if (!Array.isArray(tags)) {
    warnings.push("Invalid tags field removed.");
    return undefined;
  }

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const tag of tags) {
    if (!isNonEmptyString(tag)) {
      warnings.push("Invalid tag entry removed.");
      continue;
    }

    const trimmed = tag.trim().slice(0, 80);
    const key = trimmed.toLowerCase();

    if (seen.has(key)) continue;

    seen.add(key);
    normalized.push(trimmed);
  }

  return normalized;
}

function normalizeOfficeLocations(
  officeLocations: unknown,
  warnings: string[]
): string[] | undefined {
  if (officeLocations === undefined) return undefined;

  if (!Array.isArray(officeLocations)) {
    warnings.push(
      "Invalid office locations field replaced with an empty list."
    );
    return undefined;
  }

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const office of officeLocations) {
    if (!isNonEmptyString(office)) {
      warnings.push("Invalid office location entry removed.");
      continue;
    }

    const trimmed = office.trim();
    const key = trimmed.toLowerCase();

    if (seen.has(key)) continue;

    seen.add(key);
    normalized.push(trimmed);
  }

  return normalized.length > 0 ? normalized : undefined;
}

function normalizeJob(
  value: Record<string, unknown>,
  warnings: string[]
): Job {
  const job = value as unknown as Job;

  const postedAt = normalizeOptionalDate(
    value.postedAt,
    "posted date",
    warnings
  );

  const updatedAt = normalizeOptionalDate(
    value.updatedAt,
    "updated date",
    warnings
  );

  const applicationDeadline = normalizeOptionalDate(
    value.applicationDeadline,
    "application deadline",
    warnings
  );

  const salary = normalizeOptionalSalary(value, warnings);

  const workplaceType = VALID_WORKPLACE_TYPES.includes(
    value.workplaceType as WorkplaceType
  )
    ? value.workplaceType as WorkplaceType
    : "unknown";

  if (workplaceType !== value.workplaceType) {
    warnings.push("Invalid workplace type replaced with unknown.");
  }

  const employmentType = VALID_EMPLOYMENT_TYPES.includes(
    value.employmentType as EmploymentType
  )
    ? value.employmentType as EmploymentType
    : "unknown";

  if (employmentType !== value.employmentType) {
    warnings.push("Invalid employment type replaced with unknown.");
  }

  const location = isNonEmptyString(value.location)
    ? value.location.trim()
    : "";

  if (
    value.location !== undefined &&
    typeof value.location !== "string"
  ) {
    warnings.push("Invalid primary location replaced with an empty value.");
  }

  const locations = normalizeLocations(
    location,
    value.locations,
    warnings
  );

  const officeLocations = normalizeOfficeLocations(
    value.officeLocations,
    warnings
  );

  const tags = normalizeTags(value.tags, warnings);

  const description = typeof value.description === "string"
    ? value.description.trim()
    : "";

  if (typeof value.description !== "string") {
    warnings.push("Invalid description replaced with an empty value.");
  }

  const department = isNonEmptyString(value.department)
    ? value.department.trim()
    : undefined;

  if (
    value.department !== undefined &&
    value.department !== null &&
    typeof value.department !== "string"
  ) {
    warnings.push("Invalid department removed.");
  }

  const requisitionId = isNonEmptyString(value.requisitionId)
    ? value.requisitionId.trim()
    : undefined;

  const sourceBoardId = isNonEmptyString(value.sourceBoardId)
    ? value.sourceBoardId.trim()
    : undefined;

  const originalUrl = isValidHttpUrl(value.originalUrl)
    ? value.originalUrl.trim()
    : job.sourceUrl.trim();

  if (
    value.originalUrl !== undefined &&
    !isValidHttpUrl(value.originalUrl)
  ) {
    warnings.push("Invalid original URL replaced with source URL.");
  }

  return {
    ...job,
    id: job.id.trim(),
    externalId: job.externalId.trim(),
    sourceBoardId,
    company: job.company.trim(),
    title: job.title.trim(),
    description,
    location,
    locations,
    officeLocations,
    tags,
    workplaceType,
    employmentType,
    department,
    postedAt,
    updatedAt,
    firstSeenAt: job.firstSeenAt.trim(),
    lastVerifiedAt: job.lastVerifiedAt.trim(),
    applicationDeadline,
    requisitionId,
    sourceUrl: job.sourceUrl.trim(),
    originalUrl,
    applicationUrl: job.applicationUrl.trim(),
    ...salary,
  };
}

export function checkJobQuality(
  jobs: unknown[]
): JobQualityReport {
  const accepted: Job[] = [];
  const rejected: RejectedJob[] = [];
  const duplicates: DuplicateJob[] = [];
  const warnings: JobWarning[] = [];

  const seenJobs = new Map<string, string>();

  for (const value of jobs) {
    const jobId =
      isRecord(value) && isNonEmptyString(value.id)
        ? value.id.trim()
        : "unknown";

    const errors = validateJob(value);

    if (errors.length > 0) {
      rejected.push({ jobId, errors });
      continue;
    }

    const record = value as Record<string, unknown>;

    const source = record.source as JobSource;
    const externalId = (record.externalId as string).trim();

    const sourceBoardId = isNonEmptyString(record.sourceBoardId)
      ? record.sourceBoardId.trim()
      : "legacy";

    // External IDs are unique within an employer board,
    // not necessarily across every employer using an ATS.
    const duplicateKey =
      `${source}:${sourceBoardId}:${externalId}`;

    const existingJobId = seenJobs.get(duplicateKey);

    if (existingJobId) {
      duplicates.push({
        jobId,
        duplicateOf: existingJobId,
      });
      continue;
    }

    seenJobs.set(duplicateKey, jobId);

    const jobWarnings: string[] = [];
    const normalizedJob = normalizeJob(record, jobWarnings);

    accepted.push(normalizedJob);

    if (jobWarnings.length > 0) {
      warnings.push({
        jobId,
        warnings: jobWarnings,
      });
    }
  }

  return {
    accepted,
    rejected,
    duplicates,
    warnings,
  };
}
