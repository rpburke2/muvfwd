
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";

import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { Job } from "../types/job.js";

import { checkJobQuality } from "../utils/jobQuality.js";
import { classifyJobs } from "../utils/jobRelevance.js";
import { createJobKey } from "../utils/jobLifecycle.js";
import { getUnsafeFeedReduction } from "../utils/feedGuard.js";
import { partitionJobsBySourceEligibility } from "./sourceCompliance.js";

const INPUT_FILE = resolve("output", "all-jobs.json");
const OUTPUT_FILE = resolve("public", "jobs.json");

const MINIMUM_PREVIOUS_JOBS_FOR_DROP_CHECK = 20;
const MAX_ALLOWED_PUBLIC_FEED_DROP_RATIO = 0.5;
const MINIMUM_ABSOLUTE_PUBLIC_FEED_DROP = 10;

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

async function readJsonFile(
  filePath: string,
): Promise<unknown> {
  const raw = await readFile(filePath, "utf-8");

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(
      `The file contains invalid JSON: ${filePath}`,
    );
  }
}

async function readExistingPublicFeed(): Promise<Job[] | null> {
  let data: unknown;

  try {
    data = await readJsonFile(OUTPUT_FILE);
  } catch (error: unknown) {
    if (isMissingFile(error)) {
      return null;
    }

    throw error;
  }

  if (!Array.isArray(data)) {
    throw new Error(
      "The existing public feed is not a JSON array. " +
      "Publishing was stopped to preserve the current feed.",
    );
  }

  const report = checkJobQuality(data);

  if (
    report.rejected.length > 0 ||
    report.duplicates.length > 0
  ) {
    throw new Error(
      "The existing public feed failed validation. " +
      `Rejected: ${report.rejected.length}, ` +
      `duplicates: ${report.duplicates.length}. ` +
      "Publishing was stopped to preserve the current feed.",
    );
  }

  return report.accepted;
}

function validatePublicFeedSize(
  previousJobs: Job[] | null,
  nextJobs: Job[],
): void {
  if (!previousJobs || previousJobs.length === 0) {
    return;
  }

  if (nextJobs.length === 0) {
    throw new Error(
      "The new public feed contains zero jobs while the existing feed is populated. " +
      "The existing public feed was left untouched.",
    );
  }

  const unsafe = getUnsafeFeedReduction(
    previousJobs.length,
    nextJobs.length,
    {
      minimumPreviousJobs: MINIMUM_PREVIOUS_JOBS_FOR_DROP_CHECK,
      minimumAbsoluteDrop: MINIMUM_ABSOLUTE_PUBLIC_FEED_DROP,
      maxDropRatio: MAX_ALLOWED_PUBLIC_FEED_DROP_RATIO,
    },
  );

  if (unsafe) {
    throw new Error(
      "Suspicious public feed reduction detected. " +
      `Previous: ${previousJobs.length}, new: ${nextJobs.length}, ` +
      `reduction: ${Math.round(unsafe.reductionRatio * 100)}%. ` +
      "Manual investigation is required. " +
      "The existing public feed was left untouched.",
    );
  }
}

function comparableJob(job: Job): Record<string, unknown> {
  const {
    lastVerifiedAt: _lastVerifiedAt,
    ...meaningfulFields
  } = job;

  return meaningfulFields;
}

function hasMeaningfulChanges(
  previous: Job,
  current: Job,
): boolean {
  return !isDeepStrictEqual(
    comparableJob(previous),
    comparableJob(current),
  );
}

async function writeJsonAtomically(
  filePath: string,
  data: unknown,
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });

  const suffix = `${process.pid}.${Date.now()}`;
  const temporaryFile = `${filePath}.${suffix}.tmp`;

  try {
    await writeFile(
      temporaryFile,
      JSON.stringify(data, null, 2),
      {
        encoding: "utf-8",
        flag: "wx",
      },
    );

    await rename(temporaryFile, filePath);
  } catch (error: unknown) {
    try {
      await unlink(temporaryFile);
    } catch {
      // Preserve the original write or rename error.
    }

    throw error;
  }
}

function countChanges(
  previousJobs: Job[] | null,
  nextJobs: Job[],
): {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
} {
  const previousByKey = new Map(
    (previousJobs ?? []).map((job) => [
      createJobKey(job),
      job,
    ]),
  );

  const nextKeys = new Set<string>();

  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const job of nextJobs) {
    const key = createJobKey(job);
    nextKeys.add(key);

    const previous = previousByKey.get(key);

    if (!previous) {
      added += 1;
    } else if (hasMeaningfulChanges(previous, job)) {
      updated += 1;
    } else {
      unchanged += 1;
    }
  }

  let removed = 0;

  for (const key of previousByKey.keys()) {
    if (!nextKeys.has(key)) {
      removed += 1;
    }
  }

  return {
    added,
    updated,
    unchanged,
    removed,
  };
}

async function main(): Promise<void> {
  console.log("\nMuvFwd job publishing started...\n");

  // Read the complete internal ingestion dataset.
  const raw = await readFile(INPUT_FILE, "utf-8");

  let data: unknown;

  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      "The ingestion dataset contains invalid JSON. Nothing was published.",
    );
  }

  if (!Array.isArray(data)) {
    throw new Error(
      "The ingestion dataset is not a JSON array. Nothing was published.",
    );
  }

  console.log(`Source records: ${data.length}`);

  // Validate the internal dataset before classification.
  const sourceReport = checkJobQuality(data);

  console.log(`Source accepted: ${sourceReport.accepted.length}`);
  console.log(`Source rejected: ${sourceReport.rejected.length}`);
  console.log(`Source duplicates: ${sourceReport.duplicates.length}`);

  if (
    sourceReport.rejected.length > 0 ||
    sourceReport.duplicates.length > 0
  ) {
    throw new Error(
      "The ingestion dataset failed quality validation. " +
      `Rejected: ${sourceReport.rejected.length}, ` +
      `duplicates: ${sourceReport.duplicates.length}. ` +
      "Nothing was published.",
    );
  }

  // Validate stable job identity before classification.
  for (const value of sourceReport.accepted) {
    if (!isRecord(value)) {
      throw new Error(
        "The ingestion dataset contains an invalid job record.",
      );
    }

    try {
      createJobKey(value as unknown as Job);
    } catch {
      throw new Error(
        "The ingestion dataset contains a job without a valid stable identity. " +
        "Nothing was published.",
      );
    }
  }

  // Reclassify the complete dataset using the current classifier.
  const classifiedJobs = classifyJobs(sourceReport.accepted);

  const relevantJobs = classifiedJobs.filter(
    (job) => job.relevanceStatus === "relevant",
  );

  const reviewJobs = classifiedJobs.filter(
    (job) => job.relevanceStatus === "review",
  );

  const excludedJobs = classifiedJobs.filter(
    (job) => job.relevanceStatus === "excluded",
  );

  // Only relevant and review listings enter the public feed.
  const publishableJobs = [
    ...relevantJobs,
    ...reviewJobs,
  ];

  // Enforcement point 3: publication. Prohibited and unresolved providers are
  // removed even if stale records reached the internal dataset. A provider with
  // no compliance record is a configuration error and fails closed.
  const eligibility = partitionJobsBySourceEligibility(publishableJobs);

  if (eligibility.unreviewedSources.length > 0) {
    throw new Error(
      "The ingestion dataset contains source(s) with no documented compliance " +
      `review: ${eligibility.unreviewedSources.join(", ")}. ` +
      "Nothing was published.",
    );
  }

  for (const excluded of eligibility.excluded) {
    console.warn(
      `Compliance filter: excluded ${excluded.count} ${excluded.displayName} ` +
      `listing(s) (source status: ${excluded.status}).`,
    );
  }

  // Validate the public dataset independently.
  const publicReport = checkJobQuality(eligibility.jobs);

  if (
    publicReport.rejected.length > 0 ||
    publicReport.duplicates.length > 0
  ) {
    throw new Error(
      "The public dataset failed quality validation. " +
      `Rejected: ${publicReport.rejected.length}, ` +
      `duplicates: ${publicReport.duplicates.length}. ` +
      "The existing public feed was left untouched.",
    );
  }

  // Reapply classification after quality normalization so that
  // career-area and relevance metadata remain in the published feed.
  const finalJobs: Job[] = classifyJobs(publicReport.accepted);

  // Independently validate the final published records.
  const finalReport = checkJobQuality(finalJobs);

  if (
    finalReport.rejected.length > 0 ||
    finalReport.duplicates.length > 0
  ) {
    throw new Error(
      "The final public feed failed quality validation. " +
      "The existing public feed was left untouched.",
    );
  }

  // Validate stable identities in the final public feed.
  for (const job of finalReport.accepted) {
    try {
      createJobKey(job);
    } catch {
      throw new Error(
        "The final public feed contains a job without a valid stable identity. " +
        "Nothing was published.",
      );
    }
  }

  const validatedJobs = finalReport.accepted;

  // Inspect the existing public feed before replacing it.
  const previousJobs = await readExistingPublicFeed();

  // Stop suspicious reductions before writing anything.
  validatePublicFeedSize(previousJobs, validatedJobs);

  // Calculate changes using stable source identities.
  const changes = countChanges(previousJobs, validatedJobs);

  // Replace the public feed only after every validation succeeds.
  await writeJsonAtomically(OUTPUT_FILE, validatedJobs);

  console.log("\n--- PUBLISHING SUMMARY ---");
  console.log(`Total source listings: ${classifiedJobs.length}`);
  console.log(`Relevant listings: ${relevantJobs.length}`);
  console.log(`Review listings: ${reviewJobs.length}`);
  console.log(`Excluded listings: ${excludedJobs.length}`);

  for (const excluded of eligibility.excluded) {
    console.log(
      `Compliance-excluded ${excluded.displayName} (${excluded.status}): ` +
      `${excluded.count}`,
    );
  }

  console.log("--------------------------");
  console.log(`Previously published: ${previousJobs?.length ?? 0}`);
  console.log(`Added: ${changes.added}`);
  console.log(`Updated: ${changes.updated}`);
  console.log(`Unchanged: ${changes.unchanged}`);
  console.log(`Removed from public feed: ${changes.removed}`);
  console.log(`Published listings: ${validatedJobs.length}`);
  console.log(`Public feed: ${OUTPUT_FILE}`);
  console.log("\nJob publishing completed successfully.\n");
}

main().catch((error: unknown) => {
  console.error("\nMuvFwd job publishing failed:");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
