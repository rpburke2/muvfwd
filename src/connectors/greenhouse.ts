
import type {
  Job,
  WorkplaceType,
} from "../types/job.js";

interface GreenhouseLocation {
  name?: string;
}

interface GreenhouseDepartment {
  name?: string;
}

interface GreenhouseOffice {
  name?: string;
}

interface GreenhouseJob {
  id: number;
  title: string;
  company_name?: string;
  absolute_url: string;
  content?: string;
  location?: GreenhouseLocation;
  departments?: GreenhouseDepartment[];
  offices?: GreenhouseOffice[];
  first_published?: string;
  updated_at?: string;
  requisition_id?: string | null;
  application_deadline?: string | null;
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

function isOptionalString(
  value: unknown
): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isOptionalNullableString(
  value: unknown
): value is string | null | undefined {
  return (
    value === undefined ||
    value === null ||
    typeof value === "string"
  );
}


function isValidGreenhouseUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;

  try {
    const url = new URL(value);

    const hostname = url.hostname.toLowerCase();

    const isGreenhouseDomain =
      hostname === "greenhouse.io" ||
      hostname.endsWith(".greenhouse.io");

    const isOscarCareersDomain =
      hostname === "oscarhealth.com" ||
      hostname.endsWith(".oscarhealth.com");

    return (
      url.protocol === "https:" &&
      (isGreenhouseDomain || isOscarCareersDomain) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}


function isOptionalNamedObject(value: unknown): boolean {
  return (
    value === undefined ||
    (
      isRecord(value) &&
      isOptionalString(value.name)
    )
  );
}

function isOptionalNamedArray(value: unknown): boolean {
  return (
    value === undefined ||
    (
      Array.isArray(value) &&
      value.every(
        (item) =>
          isRecord(item) &&
          isOptionalString(item.name)
      )
    )
  );
}

function isGreenhouseJob(
  value: unknown
): value is GreenhouseJob {
  if (!isRecord(value)) return false;

  return (
    typeof value.id === "number" &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    isNonEmptyString(value.title) &&
    isValidGreenhouseUrl(value.absolute_url) &&
    isOptionalString(value.company_name) &&
    isOptionalString(value.content) &&
    isOptionalNamedObject(value.location) &&
    isOptionalNamedArray(value.departments) &&
    isOptionalNamedArray(value.offices) &&
    isOptionalString(value.first_published) &&
    isOptionalString(value.updated_at) &&
    isOptionalNullableString(value.requisition_id) &&
    isOptionalNullableString(value.application_deadline)
  );
}

function decodeHtmlEntities(value: string): string {
  const namedEntities: Record<string, string> = {
    amp: "&",
    apos: "'",
    quot: '"',
    lt: "<",
    gt: ">",
    nbsp: "\u00A0",
    ndash: "\u2013",
    mdash: "\u2014",
    rsquo: "\u2019",
    lsquo: "\u2018",
    rdquo: "\u201D",
    ldquo: "\u201C",
    copy: "\u00A9",
    reg: "\u00AE",
  };

  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (entity, code: string) => {
      if (code.startsWith("#x") || code.startsWith("#X")) {
        const codePoint = Number.parseInt(code.slice(2), 16);

        if (
          !Number.isInteger(codePoint) ||
          codePoint < 0 ||
          codePoint > 0x10ffff ||
          (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) {
          return "\uFFFD";
        }

        return String.fromCodePoint(codePoint);
      }

      if (code.startsWith("#")) {
        const codePoint = Number.parseInt(code.slice(1), 10);

        if (
          !Number.isInteger(codePoint) ||
          codePoint < 0 ||
          codePoint > 0x10ffff ||
          (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) {
          return "\uFFFD";
        }

        return String.fromCodePoint(codePoint);
      }

      return namedEntities[code] ?? entity;
    }
  );
}

function htmlToPlainText(value: string): string {
  // Decode entities before removing tags so encoded markup
  // cannot survive the tag-removal step.
  const decoded = decodeHtmlEntities(value);

  const withoutUnsafeContent = decoded
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");

  const withLineBreaks = withoutUnsafeContent
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(
      /<\/(p|div|section|article|h[1-6]|li|ul|ol|tr|table|blockquote)\s*>/gi,
      "\n"
    )
    .replace(
      /<(p|div|section|article|h[1-6]|li|ul|ol|tr|table|blockquote)\b[^>]*>/gi,
      "\n"
    );

  const withoutTags = withLineBreaks.replace(/<[^>]*>/g, "");

  return withoutTags
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseLocations(locationText: string): string[] {
  return locationText
    .split(";")
    .map((location) => location.trim())
    .filter(Boolean);
}

function uniqueLocations(locations: string[]): string[] {
  const seen = new Set<string>();

  return locations.filter((location) => {
    const normalized = location.trim();
    const key = normalized.toLowerCase();

    if (!normalized || seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

function determineWorkplaceType(
  locationText: string
): WorkplaceType {
  const text = locationText.toLowerCase();

  const hasRemote = /\bremote\b/.test(text);
  const hasHybrid = /\bhybrid\b/.test(text);
  const hasOnsite = /\b(on[- ]?site|in[- ]office)\b/.test(text);

  const matches = [
    hasRemote,
    hasHybrid,
    hasOnsite,
  ].filter(Boolean).length;

  if (matches !== 1) {
    return "unknown";
  }

  if (hasRemote) return "remote";
  if (hasHybrid) return "hybrid";
  if (hasOnsite) return "onsite";

  return "unknown";
}

function normalizeGreenhouseJob(
  greenhouseJob: GreenhouseJob,
  firstSeenAt: string
): Job {
  const location = greenhouseJob.location?.name?.trim() ?? "";

  const departments = (greenhouseJob.departments ?? [])
    .map((department) => department.name?.trim())
    .filter((name): name is string => Boolean(name));

  const officeLocations = uniqueLocations(
    (greenhouseJob.offices ?? [])
      .map((office) => office.name?.trim() ?? "")
      .filter(Boolean)
  );

  const locations = uniqueLocations(
    parseLocations(location)
  );

  return {
    id: `greenhouse-${greenhouseJob.id}`,
    externalId: String(greenhouseJob.id),

    company: greenhouseJob.company_name?.trim() ?? "",
    title: greenhouseJob.title.trim(),

    description: htmlToPlainText(
      greenhouseJob.content ?? ""
    ),

    location,
    locations,
    officeLocations,

    workplaceType: determineWorkplaceType(location),

    department: departments.join(", ") || undefined,

    employmentType: "unknown",

    postedAt: greenhouseJob.first_published ?? undefined,
    updatedAt: greenhouseJob.updated_at ?? undefined,

    firstSeenAt,
    lastVerifiedAt: firstSeenAt,

    source: "greenhouse",

    sourceUrl: greenhouseJob.absolute_url,
    originalUrl: greenhouseJob.absolute_url,
    applicationUrl: greenhouseJob.absolute_url,

    requisitionId: greenhouseJob.requisition_id ?? undefined,
    applicationDeadline:
      greenhouseJob.application_deadline ?? undefined,
  };
}

export async function fetchGreenhouseJobs(
  boardToken: string
): Promise<Job[]> {
  if (!/^[a-zA-Z0-9_-]+$/.test(boardToken)) {
    throw new Error("Invalid Greenhouse board token.");
  }

  const url =
    `https://boards-api.greenhouse.io/v1/boards/` +
    `${encodeURIComponent(boardToken)}/jobs?content=true`;

  let response: Response;

  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: "application/json",
      },
    });
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(
        `Greenhouse request timed out for "${boardToken}".`
      );
    }

    throw new Error(
      `Unable to reach Greenhouse for "${boardToken}".`
    );
  }

  if (!response.ok) {
    throw new Error(
      `Greenhouse request failed for "${boardToken}": ` +
      `${response.status} ${response.statusText}`
    );
  }

  let data: unknown;

  try {
    data = await response.json();
  } catch {
    throw new Error(
      `Greenhouse returned invalid JSON for "${boardToken}".`
    );
  }

  if (
    !isRecord(data) ||
    !Array.isArray(data.jobs)
  ) {
    throw new Error(
      `Unexpected Greenhouse response for "${boardToken}".`
    );
  }

  const jobs = data.jobs;

  for (let index = 0; index < jobs.length; index += 1) {
    if (!isGreenhouseJob(jobs[index])) {
      throw new Error(
        `Invalid Greenhouse job record at index ${index} ` +
        `for "${boardToken}". Ingestion stopped to prevent ` +
        `incomplete data from being saved.`
      );
    }
  }

  const firstSeenAt = new Date().toISOString();

  return jobs.map((job) =>
    normalizeGreenhouseJob(job, firstSeenAt)
  );
}
