
import {
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";

import { dirname, resolve } from "node:path";

import type { Job } from "../types/job.js";

import { checkJobQuality } from "../utils/jobQuality.js";
import { classifyJobs } from "../utils/jobRelevance.js";

const INPUT_FILE = resolve("output", "all-jobs.json");
const OUTPUT_FILE = resolve("public", "jobs.json");

async function writeJsonAtomically(
  filePath: string,
  data: unknown
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });

  const temporaryFile = `${filePath}.tmp`;

  await writeFile(
    temporaryFile,
    JSON.stringify(data, null, 2),
    "utf-8"
  );

  await rename(temporaryFile, filePath);
}

async function main(): Promise<void> {
  console.log("\nMuvFwd job publishing started...\n");

  // Read the complete ingestion dataset.
  const raw = await readFile(INPUT_FILE, "utf-8");

  let data: unknown;

  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      "The ingestion dataset contains invalid JSON. Nothing was published."
    );
  }

  if (!Array.isArray(data)) {
    throw new Error(
      "The ingestion dataset is not a JSON array. Nothing was published."
    );
  }

  console.log(`Source records: ${data.length}`);

  // Validate the source dataset before classification.
  const sourceReport = checkJobQuality(data);

  if (
    sourceReport.rejected.length > 0 ||
    sourceReport.duplicates.length > 0
  ) {
    throw new Error(
      "The ingestion dataset failed quality validation. " +
      `Rejected: ${sourceReport.rejected.length}, ` +
      `duplicates: ${sourceReport.duplicates.length}. ` +
      "Nothing was published."
    );
  }

  // Reclassify the complete dataset using the current classifier.
  const classifiedJobs = classifyJobs(sourceReport.accepted);

  const relevantJobs = classifiedJobs.filter(
    (job) => job.relevanceStatus === "relevant"
  );

  const reviewJobs = classifiedJobs.filter(
    (job) => job.relevanceStatus === "review"
  );

  const excludedJobs = classifiedJobs.filter(
    (job) => job.relevanceStatus === "excluded"
  );

  // Only relevant and review listings enter the public feed.
  const publishableJobs = [
    ...relevantJobs,
    ...reviewJobs,
  ];

  // Validate the public dataset independently.
  const publicReport = checkJobQuality(publishableJobs);

  if (
    publicReport.rejected.length > 0 ||
    publicReport.duplicates.length > 0
  ) {
    throw new Error(
      "The public dataset failed quality validation. " +
      `Rejected: ${publicReport.rejected.length}, ` +
      `duplicates: ${publicReport.duplicates.length}. ` +
      "The existing public feed was left untouched."
    );
  }

  // Reapply classification after quality normalization so that
  // career-area and relevance metadata remain in the published feed.
  const finalJobs: Job[] = classifyJobs(publicReport.accepted);

  await writeJsonAtomically(OUTPUT_FILE, finalJobs);

  console.log("\n--- PUBLISHING SUMMARY ---");
  console.log(`Total source listings: ${classifiedJobs.length}`);
  console.log(`Relevant listings: ${relevantJobs.length}`);
  console.log(`Review listings: ${reviewJobs.length}`);
  console.log(`Excluded listings: ${excludedJobs.length}`);
  console.log("--------------------------");
  console.log(`Published listings: ${finalJobs.length}`);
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
