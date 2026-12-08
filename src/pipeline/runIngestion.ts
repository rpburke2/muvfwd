
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";

import type { Job } from "../types/job.js";
import type {
  JobLifecycleRecord,
  JobLifecycleState,
} from "../types/jobLifecycle.js";

import { fetchGreenhouseJobs } from "../connectors/greenhouse.js";
import { fetchLeverJobs } from "../connectors/lever.js";
import { fetchAshbyJobs } from "../connectors/ashby.js";

import { checkJobQuality } from "../utils/jobQuality.js";

import {
  createInitialJobLifecycleState,
  createJobKey,
  reconcileJobLifecycle,
} from "../utils/jobLifecycle.js";

interface SourceConfig {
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

interface PendingFile {
  filePath: string;
  temporaryFile: string;
  data: unknown;
}

const OUTPUT_DIRECTORY = resolve("output");
const STATE_DIRECTORY = resolve("state");

const COMBINED_OUTPUT_FILE = resolve(
  OUTPUT_DIRECTORY,
  "all-jobs.json",
);

const LIFECYCLE_FILE = resolve(
  STATE_DIRECTORY,
  "job-lifecycle.json",
);

// A sudden reduction of this size requires investigation.
const MINIMUM_PREVIOUS_JOBS_FOR_DROP_CHECK = 20;
const MAX_ALLOWED_FEED_DROP_RATIO = 0.5;
const MINIMUM_ABSOLUTE_FEED_DROP = 10;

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
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isValidDateString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    Number.isFinite(Date.parse(value))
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
      `Existing dataset contains invalid JSON: ${filePath}`,
    );
  }
}

async function readPreviousJobs(
  filePath: string,
  config: SourceConfig,
): Promise<Job[]> {
  let data: unknown;

  try {
    data = await readJsonFile(filePath);
  } catch (error: unknown) {
    if (isMissingFile(error)) {
      return [];
    }

    throw error;
  }

  if (!Array.isArray(data)) {
    throw new Error(
      `Existing dataset is not a JSON array: ${filePath}`,
    );
  }

  const records = data.map((value) => {
    if (!isRecord(value)) {
      return value;
    }

    const existingBoardId = value.sourceBoardId;

    if (
      typeof existingBoardId === "string" &&
      existingBoardId.trim() !== "" &&
      existingBoardId !== config.id
    ) {
      throw new Error(
        `Board identity mismatch in ${filePath}. ` +
        `Expected ${config.id}, found ${existingBoardId}.`,
      );
    }

    if (value.source !== config.source) {
      throw new Error(
        `Source mismatch in ${filePath}. ` +
        `Expected ${config.source}, found ${String(value.source)}.`,
      );
    }

    return {
      ...value,
      sourceBoardId: config.id,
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
      `duplicates: ${report.duplicates.length}.`,
    );
  }

  return report.accepted;
}

function validateLifecycleRecord(
  value: unknown,
  validBoards: Map<string, SourceConfig>,
): value is JobLifecycleRecord {
  if (!isRecord(value)) {
    return false;
  }

  if (
    typeof value.jobKey !== "string" ||
    typeof value.source !== "string" ||
    typeof value.sourceBoardId !== "string" ||
    typeof value.externalId !== "string" ||
    !["active", "missing", "retired"].includes(
      String(value.status),
    ) ||
    !isValidDateString(value.firstSeenAt) ||
    !isValidDateString(value.lastSeenAt) ||
    typeof value.consecutiveMisses !== "number" ||
    !Number.isInteger(value.consecutiveMisses) ||
    value.consecutiveMisses < 0 ||
    !isRecord(value.lastKnownJob)
  ) {
    return false;
  }

  const board = validBoards.get(value.sourceBoardId);

  if (!board || value.source !== board.source) {
    return false;
  }

  if (
    value.status === "active" &&
    value.consecutiveMisses !== 0
  ) {
    return false;
  }

  if (
    value.status !== "active" &&
    (
      value.consecutiveMisses < 1 ||
      !isValidDateString(value.firstMissingAt) ||
      !isValidDateString(value.lastMissingAt)
    )
  ) {
    return false;
  }

  if (
    value.status === "retired" &&
    !isValidDateString(value.retiredAt)
  ) {
    return false;
  }

  if (
    value.firstMissingAt !== undefined &&
    !isValidDateString(value.firstMissingAt)
  ) {
    return false;
  }

  if (
    value.lastMissingAt !== undefined &&
    !isValidDateString(value.lastMissingAt)
  ) {
    return false;
  }

  if (
    value.retiredAt !== undefined &&
    !isValidDateString(value.retiredAt)
  ) {
    return false;
  }

  const jobReport = checkJobQuality([value.lastKnownJob]);

  if (
    jobReport.accepted.length !== 1 ||
    jobReport.rejected.length > 0 ||
    jobReport.duplicates.length > 0
  ) {
    return false;
  }

  const job = jobReport.accepted[0];

  try {
    if (
      job.source !== value.source ||
      job.sourceBoardId !== value.sourceBoardId ||
      job.externalId !== value.externalId ||
      createJobKey(job) !== value.jobKey ||
      job.firstSeenAt !== value.firstSeenAt
    ) {
      return false;
    }
  } catch {
    return false;
  }

  return true;
}

async function readLifecycleState(): Promise<
  JobLifecycleState | null
> {
  let data: unknown;

  try {
    data = await readJsonFile(LIFECYCLE_FILE);
  } catch (error: unknown) {
    if (isMissingFile(error)) {
      return null;
    }

    throw error;
  }

  if (
    !isRecord(data) ||
    data.version !== 1 ||
    !isValidDateString(data.updatedAt) ||
    !Array.isArray(data.records)
  ) {
    throw new Error(
      "Existing lifecycle state has an invalid structure. " +
      "No ingestion files will be updated.",
    );
  }

  const validBoards = new Map(
    SOURCES.map((config) => [config.id, config]),
  );

  const records: JobLifecycleRecord[] = [];

  const seenKeys = new Set<string>();

  for (const value of data.records) {
    if (!validateLifecycleRecord(value, validBoards)) {
      throw new Error(
        "Existing lifecycle state contains an invalid record. " +
        "No ingestion files will be updated.",
      );
    }

    if (seenKeys.has(value.jobKey)) {
      throw new Error(
        `Duplicate lifecycle identity: ${value.jobKey}`,
      );
    }

    seenKeys.add(value.jobKey);
    records.push(value);
  }

  return {
    version: 1,
    updatedAt: data.updatedAt,
    records,
  };
}

function getBoardJobsFromLifecycle(
  state: JobLifecycleState,
  boardId: string,
  includeMissing: boolean,
): Job[] {
  return state.records
    .filter((record) => {
      if (record.sourceBoardId !== boardId) {
        return false;
      }

      return includeMissing
        ? record.status !== "retired"
        : record.status === "active";
    })
    .map((record) => record.lastKnownJob);
}

function validateFeedSize(
  config: SourceConfig,
  previousJobs: Job[],
  fetchedCount: number,
): void {
  const previousCount = previousJobs.length;
  const reduction = previousCount - fetchedCount;

  if (
    previousCount < MINIMUM_PREVIOUS_JOBS_FOR_DROP_CHECK
  ) {
    return;
  }

  const reductionRatio = reduction / previousCount;

  if (
    reduction > 0 &&
    reduction >= MINIMUM_ABSOLUTE_FEED_DROP &&
    reductionRatio > MAX_ALLOWED_FEED_DROP_RATIO
  ) {
    throw new Error(
      `Suspicious feed reduction for ${config.name}. ` +
      `Previous: ${previousCount}, fetched: ${fetchedCount}, ` +
      `reduction: ${Math.round(reductionRatio * 100)}%. ` +
      "Manual investigation is required. Previous data will be preserved.",
    );
  }
}

async function processSource(
  config: SourceConfig,
  previousFeedJobs: Job[],
  historicalJobs: Job[],
): Promise<SourceResult> {
  console.log(`\nFetching ${config.name} (${config.id})...`);

  try {
    const fetchedJobs = await config.fetchJobs();

    console.log(`  Retrieved: ${fetchedJobs.length}`);

    for (const job of fetchedJobs) {
      if (job.source !== config.source) {
        throw new Error(
          `Unexpected source for ${job.company} - ${job.title}. ` +
          `Expected ${config.source}, received ${job.source}.`,
        );
      }

      if (
        job.sourceBoardId &&
        job.sourceBoardId.trim() !== "" &&
        job.sourceBoardId !== config.id
      ) {
        throw new Error(
          `Unexpected board identity for ${job.company} - ${job.title}. ` +
          `Expected ${config.id}, received ${job.sourceBoardId}.`,
        );
      }
    }

    const boardJobs = fetchedJobs.map((job) => ({
      ...job,
      sourceBoardId: config.id,
    }));

    const qualityReport = checkJobQuality(boardJobs);

    console.log(`  Accepted: ${qualityReport.accepted.length}`);
    console.log(`  Rejected: ${qualityReport.rejected.length}`);
    console.log(`  Duplicates: ${qualityReport.duplicates.length}`);
    console.log(`  Warnings: ${qualityReport.warnings.length}`);

    if (
      qualityReport.rejected.length > 0 ||
      qualityReport.duplicates.length > 0
    ) {
      throw new Error(
        "Feed failed quality validation. " +
        `Rejected: ${qualityReport.rejected.length}, ` +
        `duplicates: ${qualityReport.duplicates.length}.`,
      );
    }

    validateFeedSize(
      config,
      previousFeedJobs,
      qualityReport.accepted.length,
    );

    if (
      qualityReport.accepted.length === 0 &&
      previousFeedJobs.length > 0
    ) {
      throw new Error(
        "Feed returned zero jobs despite an existing populated dataset. " +
        "Previous data will be preserved.",
      );
    }

    const verifiedAt = new Date().toISOString();

    const historicalByKey = new Map(
      historicalJobs.map((job) => [
        createJobKey(job),
        job,
      ]),
    );

    const jobsWithHistory = qualityReport.accepted.map((job) => {
      const previous = historicalByKey.get(createJobKey(job));

      return {
        ...job,
        firstSeenAt: previous?.firstSeenAt ?? job.firstSeenAt,
        lastVerifiedAt: verifiedAt,
      };
    });

    const finalReport = checkJobQuality(jobsWithHistory);

    if (
      finalReport.rejected.length > 0 ||
      finalReport.duplicates.length > 0
    ) {
      throw new Error(
        "Merged jobs failed final quality validation.",
      );
    }

    console.log(`  Validated: ${finalReport.accepted.length}`);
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
      `  Preserving previous feed records: ${previousFeedJobs.length}`,
    );

    return {
      boardId: config.id,
      name: config.name,
      source: config.source,
      jobs: previousFeedJobs,
      updated: false,
      error: message,
    };
  }
}

async function writeJsonFilesAtomically(
  files: PendingFile[],
): Promise<void> {
  const stagedFiles: PendingFile[] = [];

  try {
    for (const file of files) {
      await writeFile(
        file.temporaryFile,
        JSON.stringify(file.data, null, 2),
        "utf-8",
      );

      stagedFiles.push(file);
    }
  } catch (error: unknown) {
    await Promise.all(
      stagedFiles.map(async (file) => {
        try {
          await unlink(file.temporaryFile);
        } catch {
          // Preserve the original staging error.
        }
      }),
    );

    throw error;
  }

  try {
    for (const file of stagedFiles) {
      await rename(file.temporaryFile, file.filePath);
    }
  } catch (error: unknown) {
    await Promise.all(
      stagedFiles.map(async (file) => {
        try {
          await unlink(file.temporaryFile);
        } catch {
          // Preserve the original rename error.
        }
      }),
    );

    throw error;
  }
}

async function main(): Promise<void> {
  console.log("\nMuvFwd multi-source ingestion starting...\n");

  await mkdir(OUTPUT_DIRECTORY, { recursive: true });
  await mkdir(STATE_DIRECTORY, { recursive: true });

  let lifecycleState = await readLifecycleState();

  if (lifecycleState) {
    console.log(
      `Loaded persistent lifecycle history: ${lifecycleState.records.length} records.`,
    );
  } else {
    console.log(
      "\nNo persistent lifecycle state found. Initializing from existing snapshots...",
    );

    const previousSnapshots: Job[] = [];

    for (const config of SOURCES) {
      const filePath = resolve(
        OUTPUT_DIRECTORY,
        config.outputFile,
      );

      const jobs = await readPreviousJobs(filePath, config);

      previousSnapshots.push(...jobs);
    }

    lifecycleState = createInitialJobLifecycleState(
      previousSnapshots,
      new Date().toISOString(),
    );

    console.log(
      `Initialized ${lifecycleState.records.length} historical job records.`,
    );
  }

  const previousFeedJobsByBoard = new Map<string, Job[]>();
  const historicalJobsByBoard = new Map<string, Job[]>();

  for (const config of SOURCES) {
    previousFeedJobsByBoard.set(
      config.id,
      getBoardJobsFromLifecycle(
        lifecycleState,
        config.id,
        false,
      ),
    );

    historicalJobsByBoard.set(
      config.id,
      getBoardJobsFromLifecycle(
        lifecycleState,
        config.id,
        true,
      ),
    );
  }

  const results: SourceResult[] = [];

  for (const config of SOURCES) {
    const result = await processSource(
      config,
      previousFeedJobsByBoard.get(config.id) ?? [],
      historicalJobsByBoard.get(config.id) ?? [],
    );

    results.push(result);
  }

  const successfulBoards = results
    .filter((result) => result.updated)
    .map((result) => ({
      id: result.boardId,
      source: result.source,
    }));

  const successfullyFetchedJobs = results
    .filter((result) => result.updated)
    .flatMap((result) => result.jobs);

  const verifiedAt = new Date().toISOString();

  const nextLifecycleState = reconcileJobLifecycle(
    lifecycleState,
    successfullyFetchedJobs,
    successfulBoards,
    verifiedAt,
  );

  const retainedRecords = nextLifecycleState.records.filter(
    (record) => record.status !== "retired",
  );

  const allJobs = retainedRecords.map(
    (record) => record.lastKnownJob,
  );

  const combinedReport = checkJobQuality(allJobs);

  if (
    combinedReport.rejected.length > 0 ||
    combinedReport.duplicates.length > 0
  ) {
    throw new Error(
      "Combined dataset failed quality validation. " +
      "Existing output files were left untouched.",
    );
  }

  const pendingFiles: PendingFile[] = [];

  // Individual snapshots contain the last successful feed only.
  for (const config of SOURCES) {
    const result = results.find(
      (item) => item.boardId === config.id,
    );

    const snapshotJobs = result?.updated
      ? result.jobs
      : previousFeedJobsByBoard.get(config.id) ?? [];

    const boardReport = checkJobQuality(snapshotJobs);

    if (
      boardReport.rejected.length > 0 ||
      boardReport.duplicates.length > 0
    ) {
      throw new Error(
        `Snapshot validation failed for ${config.name}.`,
      );
    }

    const filePath = resolve(
      OUTPUT_DIRECTORY,
      config.outputFile,
    );

    pendingFiles.push({
      filePath,
      temporaryFile: `${filePath}.tmp`,
      data: boardReport.accepted,
    });
  }

  pendingFiles.push({
    filePath: COMBINED_OUTPUT_FILE,
    temporaryFile: `${COMBINED_OUTPUT_FILE}.tmp`,
    data: combinedReport.accepted,
  });

  pendingFiles.push({
    filePath: LIFECYCLE_FILE,
    temporaryFile: `${LIFECYCLE_FILE}.tmp`,
    data: nextLifecycleState,
  });

  await writeJsonFilesAtomically(pendingFiles);

  console.log("\n--- INGESTION SUMMARY ---");

  for (const result of results) {
    const boardRecords = nextLifecycleState.records.filter(
      (record) => record.sourceBoardId === result.boardId,
    );

    const active = boardRecords.filter(
      (record) => record.status === "active",
    ).length;

    const missing = boardRecords.filter(
      (record) => record.status === "missing",
    ).length;

    const retired = boardRecords.filter(
      (record) => record.status === "retired",
    ).length;

    console.log(`${result.name} (${result.boardId}):`);
    console.log(
      `  Feed: ${result.updated ? "successful" : "FAILED"}`,
    );
    console.log(
      `  Lifecycle: ${active} active, ${missing} missing, ${retired} retired`,
    );

    if (result.error) {
      console.log(`  Reason: ${result.error}`);
    }
  }

  const activeCount = nextLifecycleState.records.filter(
    (record) => record.status === "active",
  ).length;

  const missingCount = nextLifecycleState.records.filter(
    (record) => record.status === "missing",
  ).length;

  const retiredCount = nextLifecycleState.records.filter(
    (record) => record.status === "retired",
  ).length;

  console.log("-------------------------");
  console.log(`Internal retained jobs: ${combinedReport.accepted.length}`);
  console.log(`Active jobs: ${activeCount}`);
  console.log(`Temporarily missing jobs: ${missingCount}`);
  console.log(`Retired jobs: ${retiredCount}`);
  console.log(`Lifecycle records: ${nextLifecycleState.records.length}`);
  console.log(`Lifecycle state: ${LIFECYCLE_FILE}`);
  console.log(`Combined dataset: ${COMBINED_OUTPUT_FILE}`);

  const failedSources = results.filter(
    (result) => !result.updated,
  );

  if (failedSources.length > 0) {
    console.error(
      `\nIngestion completed with ${failedSources.length} failed board(s).`,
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
