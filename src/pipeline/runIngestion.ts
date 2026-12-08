
import {
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";

import type { Job } from "../types/job.js";

import { fetchGreenhouseJobs } from "../connectors/greenhouse.js";
import { fetchLeverJobs } from "../connectors/lever.js";
import { fetchAshbyJobs } from "../connectors/ashby.js";

import { checkJobQuality } from "../utils/jobQuality.js";

interface SourceConfig {
  // Permanent, unique identity for this employer board.
  id: string;
  name: string;
  source: Job["source"];
  outputFile: string;
  fetchJobs: () => Promise<Job[]>;
}

interface SourceResult {
  boardId: string;
  name: string;
  source: Job["source"];
  jobs: Job[];
  updated: boolean;
  error?: string;
}

const OUTPUT_DIRECTORY = resolve("output");

const COMBINED_OUTPUT_FILE = resolve(
  OUTPUT_DIRECTORY,
  "all-jobs.json"
);

// Each employer board has its own identity and snapshot.
// New employers can be added here without sharing history.
const SOURCES: SourceConfig[] = [
  {
    id: "greenhouse:gitlab",
    name: "GitLab",
    source: "greenhouse",
    outputFile: "greenhouse-gitlab.json",
    fetchJobs: () => fetchGreenhouseJobs("gitlab"),
  },
  {
    id: "greenhouse:oscar",
    name: "Oscar Health",
    source: "greenhouse",
    outputFile: "greenhouse-oscar.json",
    fetchJobs: () => fetchGreenhouseJobs("oscar"),
  },
  {
    id: "lever:palantir",
    name: "Palantir",
    source: "lever",
    outputFile: "lever-palantir.json",
    fetchJobs: () => fetchLeverJobs("palantir", "Palantir"),
  },
  {
    id: "ashby:ramp",
    name: "Ramp",
    source: "ashby",
    outputFile: "ashby-ramp.json",
    fetchJobs: () => fetchAshbyJobs("ramp", "Ramp"),
  },
  {
    id: "ashby:notion",
    name: "Notion",
    source: "ashby",
    outputFile: "ashby-notion.json",
    fetchJobs: () => fetchAshbyJobs("notion", "Notion"),
  },
];

function isRecord(
  value: unknown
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

async function readPreviousJobs(
  filePath: string,
  boardId: string
): Promise<Job[]> {
  let raw: string;

  try {
    raw = await readFile(filePath, "utf-8");
  } catch (error: unknown) {
    if (isMissingFile(error)) {
      return [];
    }

    throw error;
  }

  let data: unknown;

  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `Existing dataset contains invalid JSON: ${filePath}`
    );
  }

  if (!Array.isArray(data)) {
    throw new Error(
      `Existing dataset is not a JSON array: ${filePath}`
    );
  }

  // Older snapshots don't have a board ID.
  // Because each file belongs to one employer, we can safely
  // assign its known identity while loading it.
  const records = data.map((value) => {
    if (!isRecord(value)) {
      return value;
    }

    const existingBoardId = value.sourceBoardId;

    if (
      typeof existingBoardId === "string" &&
      existingBoardId.trim() !== "" &&
      existingBoardId !== boardId
    ) {
      throw new Error(
        `Board identity mismatch in ${filePath}. ` +
        `Expected ${boardId}, found ${existingBoardId}.`
      );
    }

    return {
      ...value,
      sourceBoardId: boardId,
    };
  });

  const report = checkJobQuality(records);

  if (
    report.rejected.length > 0 ||
    report.duplicates.length > 0
  ) {
    throw new Error(
      `Existing dataset failed validation: ${filePath}. ` +
      `Rejected: ${report.rejected.length}, ` +
      `duplicates: ${report.duplicates.length}. ` +
      `Original file was left untouched.`
    );
  }

  return report.accepted;
}

async function writeJsonAtomically(
  filePath: string,
  data: unknown
): Promise<void> {
  const temporaryFile = `${filePath}.tmp`;

  await writeFile(
    temporaryFile,
    JSON.stringify(data, null, 2),
    "utf-8"
  );

  await rename(temporaryFile, filePath);
}

function mergeJobHistory(
  fetchedJobs: Job[],
  previousJobs: Job[],
  verifiedAt: string
): Job[] {
  const previousByKey = new Map(
    previousJobs.map((job) => [
      `${job.source}:${job.sourceBoardId}:${job.externalId}`,
      job,
    ])
  );

  return fetchedJobs.map((job) => {
    const key =
      `${job.source}:${job.sourceBoardId}:${job.externalId}`;

    const previous = previousByKey.get(key);

    return {
      ...job,

      // Preserve the original discovery timestamp.
      firstSeenAt: previous?.firstSeenAt ?? job.firstSeenAt,

      // Update only after successful retrieval and validation.
      lastVerifiedAt: verifiedAt,
    };
  });
}

async function processSource(
  config: SourceConfig,
  previousJobs: Job[]
): Promise<SourceResult> {
  console.log(`\nFetching ${config.name} (${config.id})...`);

  try {
    const fetchedJobs = await config.fetchJobs();

    console.log(`  Retrieved: ${fetchedJobs.length}`);

    // Attach the employer-board identity before quality checks.
    const boardJobs = fetchedJobs.map((job) => ({
      ...job,
      sourceBoardId: config.id,
    }));

    const qualityReport = checkJobQuality(boardJobs);

    console.log(`  Accepted: ${qualityReport.accepted.length}`);
    console.log(`  Rejected: ${qualityReport.rejected.length}`);
    console.log(`  Duplicates: ${qualityReport.duplicates.length}`);
    console.log(`  Warnings: ${qualityReport.warnings.length}`);

    if (qualityReport.rejected.length > 0) {
      throw new Error(
        `${qualityReport.rejected.length} jobs failed quality checks.`
      );
    }

    // An unexpectedly empty feed must not erase a populated snapshot.
    if (
      boardJobs.length === 0 &&
      previousJobs.length > 0
    ) {
      throw new Error(
        "Feed returned zero jobs despite an existing populated dataset. " +
        "Previous data will be preserved."
      );
    }

    const verifiedAt = new Date().toISOString();

    const jobsWithHistory = mergeJobHistory(
      qualityReport.accepted,
      previousJobs,
      verifiedAt
    );

    const finalReport = checkJobQuality(jobsWithHistory);

    if (
      finalReport.rejected.length > 0 ||
      finalReport.duplicates.length > 0
    ) {
      throw new Error(
        "Merged jobs failed final quality validation."
      );
    }

    const outputFile = resolve(
      OUTPUT_DIRECTORY,
      config.outputFile
    );

    await writeJsonAtomically(
      outputFile,
      finalReport.accepted
    );

    console.log(`  Saved: ${finalReport.accepted.length}`);
    console.log("  Source status: successful");

    return {
      boardId: config.id,
      name: config.name,
      source: config.source,
      jobs: finalReport.accepted,
      updated: true,
    };
  } catch (error: unknown) {
    const message = error instanceof Error
      ? error.message
      : String(error);

    console.error("  Source status: FAILED");
    console.error(`  Reason: ${message}`);

    console.log(
      `  Preserving previous records: ${previousJobs.length}`
    );

    return {
      boardId: config.id,
      name: config.name,
      source: config.source,
      jobs: previousJobs,
      updated: false,
      error: message,
    };
  }
}

async function main(): Promise<void> {
  console.log("\nMuvFwd multi-source ingestion starting...\n");

  await mkdir(OUTPUT_DIRECTORY, { recursive: true });

  // Load every employer snapshot independently.
  // A board's history can no longer overwrite another board's history.
  const previousSnapshots = new Map<string, Job[]>();

  for (const config of SOURCES) {
    const filePath = resolve(
      OUTPUT_DIRECTORY,
      config.outputFile
    );

    const previousJobs = await readPreviousJobs(
      filePath,
      config.id
    );

    previousSnapshots.set(config.id, previousJobs);
  }

  const results: SourceResult[] = [];

  for (const config of SOURCES) {
    const previousJobs =
      previousSnapshots.get(config.id) ?? [];

    const result = await processSource(
      config,
      previousJobs
    );

    results.push(result);
  }

  // Successful boards contribute newly verified records.
  // Failed boards retain their previous snapshots.
  const allJobs = results.flatMap(
    (result) => result.jobs
  );

  const combinedReport = checkJobQuality(allJobs);

  if (
    combinedReport.rejected.length > 0 ||
    combinedReport.duplicates.length > 0
  ) {
    throw new Error(
      "Combined dataset failed quality validation. " +
      "The existing combined dataset was left untouched."
    );
  }

  await writeJsonAtomically(
    COMBINED_OUTPUT_FILE,
    combinedReport.accepted
  );

  console.log("\n--- INGESTION SUMMARY ---");

  for (const result of results) {
    console.log(
      `${result.name} (${result.boardId}): ` +
      `${result.jobs.length} jobs | ` +
      `${result.updated ? "Updated" : "Previous data retained"}`
    );
  }

  console.log("-------------------------");
  console.log(`Total jobs: ${combinedReport.accepted.length}`);
  console.log(`Combined dataset: ${COMBINED_OUTPUT_FILE}`);

  const failedSources = results.filter(
    (result) => !result.updated
  );

  if (failedSources.length > 0) {
    console.error(
      `\nIngestion completed with ${failedSources.length} failed board(s).`
    );

    process.exitCode = 1;
  } else {
    console.log("\nAll employer boards ingested successfully.");
  }

  console.log("\nMuvFwd ingestion finished.\n");
}

main().catch((error: unknown) => {
  console.error("\nMuvFwd ingestion failed:");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
