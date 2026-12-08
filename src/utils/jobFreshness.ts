
import type { Job } from "../types/job.js";

export type JobFreshness =
  | "fresh"
  | "recent"
  | "older"
  | "aged"
  | "very-old"
  | "unknown";

export interface JobFreshnessResult {
  status: JobFreshness;
  label: string;
  ageDays: number | null;
  includeByDefault: boolean;
}

const DAY_IN_MS = 24 * 60 * 60 * 1000;

export function getJobFreshness(
  postedAt?: string,
  asOf: Date = new Date()
): JobFreshnessResult {
  const unknown: JobFreshnessResult = {
    status: "unknown",
    label: "Date unknown",
    ageDays: null,
    includeByDefault: true,
  };

  if (!postedAt || typeof postedAt !== "string") {
    return unknown;
  }

  const postedDate = new Date(postedAt);
  const referenceTime = asOf.getTime();

  if (
    Number.isNaN(postedDate.getTime()) ||
    Number.isNaN(referenceTime)
  ) {
    return unknown;
  }

  const difference = referenceTime - postedDate.getTime();

  if (difference < 0) {
    return unknown;
  }

  const ageDays = Math.floor(difference / DAY_IN_MS);

  if (ageDays <= 30) {
    return {
      status: "fresh",
      label: "Fresh",
      ageDays,
      includeByDefault: true,
    };
  }

  if (ageDays <= 60) {
    return {
      status: "recent",
      label: "Recent",
      ageDays,
      includeByDefault: true,
    };
  }

  if (ageDays <= 90) {
    return {
      status: "older",
      label: "Older",
      ageDays,
      includeByDefault: true,
    };
  }

  if (ageDays <= 180) {
    return {
      status: "aged",
      label: "Aged",
      ageDays,
      includeByDefault: true,
    };
  }

  return {
    status: "very-old",
    label: "Very old",
    ageDays,
    includeByDefault: true,
  };
}

export function getJobFreshnessForJob(
  job: Pick<Job, "postedAt">,
  asOf: Date = new Date()
): JobFreshnessResult {
  return getJobFreshness(job.postedAt, asOf);
}

export function filterJobsByDefaultFreshness<T extends Pick<Job, "postedAt">>(
  jobs: readonly T[],
  asOf: Date = new Date()
): T[] {
  return jobs.filter(
    (job) => getJobFreshnessForJob(job, asOf).includeByDefault
  );
}
