
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { Job } from "../types/job.js";
import type {
  JobLifecycleRecord,
  JobLifecycleState,
} from "../types/jobLifecycle.js";

import { checkJobQuality } from "../utils/jobQuality.js";
import { getUnsafeFeedReduction } from "../utils/feedGuard.js";

import type {
  SourceConfig,
  SourceCoverage,
} from "./sourceConfig.js";
import {
  SOURCES,
  isKnownJobSource,
  validateSourceRegistry,
} from "./sourceConfig.js";

import {
  buildArtifactSourceConfigs,
  loadCollectionArtifact,
} from "./collectionArtifact.js";

import {
  buildSourceHealthEntry,
  buildSourceHealthReport,
  publishThenWriteSourceHealth,
  type SourceHealthSkippedSource,
} from "./sourceHealth.js";

import {
  createInitialJobLifecycleState,
  createJobKey,
  reconcileJobLifecycle,
} from "../utils/jobLifecycle.js";

interface SourceResult {
  boardId: string;
  name: string;
  source: Job["source"];
  jobs: Job[];
  updated: boolean;
  coverage: SourceCoverage;
  retrieved: number;
  accepted: number;
  rejected: number;
  duplicates: number;
  added: number;
  changed: number;
  retained: number;
  warnings: string[];
  error?: string;
}

interface PendingFile {
  filePath: string;
  temporaryFile: string;
  backupFile: string;
  data: unknown;
  hadOriginal: boolean;
  installed: boolean;
}

interface LifecycleTransitions {
  newlyMissing: number;
  newlyRetired: number;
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

const SOURCE_HEALTH_FILE = resolve(
  OUTPUT_DIRECTORY,
  "source-health.json",
);

const COLLECTION_ARTIFACT_FILE = resolve(
  process.env.MUVFWD_ARTIFACT_PATH ??
    resolve(OUTPUT_DIRECTORY, "collection-artifact.json"),
);

const REQUIRE_COLLECTION_ARTIFACT =
  process.env.MUVFWD_REQUIRE_ARTIFACT === "1";

const ARTIFACT_MAX_AGE_HOURS = (() => {
  const configured = Number(
    process.env.MUVFWD_ARTIFACT_MAX_AGE_HOURS ?? "48",
  );

  return Number.isFinite(configured) && configured > 0
    ? configured
    : 48;
})();

// A sudden reduction of this size requires investigation.
const MINIMUM_PREVIOUS_JOBS_FOR_DROP_CHECK = 20;
const MAX_ALLOWED_FEED_DROP_RATIO = 0.5;
const MINIMUM_ABSOLUTE_FEED_DROP = 10;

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

  if (board) {
    if (value.source !== board.source) {
      return false;
    }
  } else {
    // Historical Python-artifact boards may be absent from this run when the
    // artifact is missing or temporarily stale. Keep their last known records
    // valid, but require a structurally valid known source and board prefix.
    if (
      !isKnownJobSource(value.source) ||
      !value.sourceBoardId.startsWith(`${value.source}:`)
    ) {
      return false;
    }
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

  if (
    value.status === "retired" &&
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

async function readLifecycleState(
  validBoards: Map<string, SourceConfig>,
): Promise<JobLifecycleState | null> {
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
  const unsafe = getUnsafeFeedReduction(
    previousJobs.length,
    fetchedCount,
    {
      minimumPreviousJobs: MINIMUM_PREVIOUS_JOBS_FOR_DROP_CHECK,
      minimumAbsoluteDrop: MINIMUM_ABSOLUTE_FEED_DROP,
      maxDropRatio: MAX_ALLOWED_FEED_DROP_RATIO,
    },
  );

  if (unsafe) {
    throw new Error(
      `Suspicious feed reduction for ${config.name}. ` +
      `Previous: ${previousJobs.length}, fetched: ${fetchedCount}, ` +
      `reduction: ${Math.round(unsafe.reductionRatio * 100)}%. ` +
      "Manual investigation is required. Previous data will be preserved.",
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

async function processSource(
  config: SourceConfig,
  previousFeedJobs: Job[],
  historicalJobs: Job[],
): Promise<SourceResult> {
  console.log(`\nFetching ${config.name} (${config.id})...`);

  const baseResult: SourceResult = {
    boardId: config.id,
    name: config.name,
    source: config.source,
    jobs: previousFeedJobs,
    updated: false,
    coverage: config.coverage ?? "complete",
    retrieved: 0,
    accepted: 0,
    rejected: 0,
    duplicates: 0,
    added: 0,
    changed: 0,
    retained: 0,
    warnings: [...(config.artifactWarnings ?? [])],
  };

  if (config.artifactStatus === "failed") {
    const reason =
      config.artifactErrors
        ?.map((error) => error.message)
        .filter(Boolean)
        .join("; ") || "Python collector reported a failed source.";

    console.error("  Source status: FAILED");
    console.error(`  Reason: ${reason}`);
    console.log(
      `  Preserving previous feed records: ${previousFeedJobs.length}`,
    );

    return {
      ...baseResult,
      error: reason,
    };
  }

  if (config.artifactStatus === "empty") {
    baseResult.retrieved = 0;

    if (baseResult.coverage === "complete") {
      // A fully-read empty board is a successful empty observation. Prior
      // listings are still retained by the normal miss/grace lifecycle policy;
      // they are never deleted merely because one refresh saw no jobs.
      baseResult.updated = true;
      baseResult.jobs = [];
      console.log("  Source status: successful empty board");
      return baseResult;
    }

    // A sampled empty observation cannot prove absence.
    console.log(
      "  Source status: sampled empty; preserving previous feed records",
    );

    return baseResult;
  }

  try {
    const fetchedJobs = await config.fetchJobs();

    if (!Array.isArray(fetchedJobs)) {
      throw new Error(
        "Connector returned an invalid response instead of a job array.",
      );
    }

    baseResult.retrieved = fetchedJobs.length;

    console.log(`  Retrieved: ${fetchedJobs.length}`);

    for (const job of fetchedJobs) {
      if (!isRecord(job)) {
        throw new Error(
          "Connector returned a listing that is not an object.",
        );
      }

      if (job.source !== config.source) {
        throw new Error(
          `Unexpected source for ${String(job.company)} - ${String(job.title)}. ` +
          `Expected ${config.source}, received ${String(job.source)}.`,
        );
      }

      if (
        job.sourceBoardId &&
        typeof job.sourceBoardId === "string" &&
        job.sourceBoardId.trim() !== "" &&
        job.sourceBoardId !== config.id
      ) {
        throw new Error(
          `Unexpected board identity for ${String(job.company)} - ${String(job.title)}. ` +
          `Expected ${config.id}, received ${job.sourceBoardId}.`,
        );
      }
    }

    const boardJobs = fetchedJobs.map((job) => ({
      ...job,
      sourceBoardId: config.id,
    }));

    const qualityReport = checkJobQuality(boardJobs);

    baseResult.accepted = qualityReport.accepted.length;
    baseResult.rejected = qualityReport.rejected.length;
    baseResult.duplicates = qualityReport.duplicates.length;

    console.log(`  Accepted: ${qualityReport.accepted.length}`);
    console.log(`  Rejected: ${qualityReport.rejected.length}`);
    console.log(`  Duplicates: ${qualityReport.duplicates.length}`);
    console.log(`  Warnings: ${qualityReport.warnings.length}`);

    for (const warning of baseResult.warnings) {
      console.warn(`  Warning: ${warning}`);
    }

    if (
      qualityReport.rejected.length > 0 ||
      qualityReport.duplicates.length > 0
    ) {
      if (config.origin !== "python-artifact") {
        throw new Error(
          "Feed failed quality validation. " +
          `Rejected: ${qualityReport.rejected.length}, ` +
          `duplicates: ${qualityReport.duplicates.length}.`,
        );
      }

      if (qualityReport.accepted.length === 0) {
        throw new Error(
          "Every artifact record failed quality validation. " +
          "Previous data will be preserved.",
        );
      }

      baseResult.coverage = "sampled";
      baseResult.warnings.push(
        `Artifact feed contained rejected/duplicate records. ` +
        `Rejected: ${qualityReport.rejected.length}, ` +
        `duplicates: ${qualityReport.duplicates.length}.`,
      );
    }

    if (config.artifactStatus === "partial") {
      baseResult.coverage = "sampled";
      baseResult.warnings.push(
        "Python collector reported a partial source; " +
        "observed jobs are imported but incomplete coverage will not close listings.",
      );

      for (const error of config.artifactErrors ?? []) {
        if (error.message) {
          baseResult.warnings.push(`Collector: ${error.message}`);
        }
      }
    }

    // A sampled board cannot prove absence, so feed-size drop checks only apply
    // to boards that claim complete coverage.
    if (baseResult.coverage === "complete") {
      validateFeedSize(
        config,
        previousFeedJobs,
        qualityReport.accepted.length,
      );
    }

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
        // Artifact jobs keep the collector's provider-read time so the UI's
        // "Source checked" value does not overstate freshness. Native
        // connectors were read now, so they use the ingestion timestamp.
        lastVerifiedAt:
          config.origin === "python-artifact"
            ? job.lastVerifiedAt
            : verifiedAt,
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

    const finalJobs = finalReport.accepted;

    for (const job of finalJobs) {
      const previous = historicalByKey.get(createJobKey(job));

      if (!previous) {
        baseResult.added += 1;
      } else if (hasMeaningfulChanges(previous, job)) {
        baseResult.changed += 1;
      } else {
        baseResult.retained += 1;
      }
    }

    baseResult.jobs = finalJobs;
    baseResult.updated = true;

    console.log(`  Validated: ${finalJobs.length}`);
    console.log(`  Added: ${baseResult.added}`);
    console.log(`  Updated: ${baseResult.changed}`);
    console.log(`  Unchanged: ${baseResult.retained}`);
    console.log(
      `  Source status: ${baseResult.coverage === "complete" ? "successful" : "sampled"}`,
    );

    return baseResult;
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
      ...baseResult,
      jobs: previousFeedJobs,
      updated: false,
      error: message,
    };
  }
}

async function cleanupTemporaryFiles(
  files: PendingFile[],
  preservedBackupFiles: Set<string> = new Set(),
): Promise<void> {
  for (const file of files) {
    try {
      await unlink(file.temporaryFile);
    } catch {
      // Temporary-file cleanup must not hide the original error.
    }

    if (preservedBackupFiles.has(file.backupFile)) {
      continue;
    }

    try {
      await unlink(file.backupFile);
    } catch {
      // Missing backups are expected after successful restoration.
    }
  }
}

async function writeJsonFilesAtomically(
  files: PendingFile[],
): Promise<void> {
  const seenPaths = new Set<string>();

  for (const file of files) {
    if (seenPaths.has(file.filePath)) {
      throw new Error(
        `Duplicate output path in ingestion transaction: ${file.filePath}`,
      );
    }

    seenPaths.add(file.filePath);
  }

  try {
    // Stage every output before touching an existing file.
    for (const file of files) {
      await mkdir(dirname(file.filePath), {
        recursive: true,
      });

      await writeFile(
        file.temporaryFile,
        JSON.stringify(file.data, null, 2),
        {
          encoding: "utf-8",
          flag: "wx",
        },
      );
    }

    // Back up every existing output before committing any replacement.
    for (const file of files) {
      try {
        await copyFile(file.filePath, file.backupFile);
        file.hadOriginal = true;
      } catch (error: unknown) {
        if (!isMissingFile(error)) {
          throw error;
        }

        file.hadOriginal = false;
      }
    }

    // Replace files one at a time. Roll back installed files on failure.
    for (const file of files) {
      await rename(file.temporaryFile, file.filePath);
      file.installed = true;
    }
  } catch (error: unknown) {
    const rollbackErrors: string[] = [];
    const preservedBackupFiles = new Set<string>();

    for (const file of [...files].reverse()) {
      if (!file.installed) {
        continue;
      }

      try {
        if (file.hadOriginal) {
          // Copy instead of moving the backup. If restoration fails,
          // the original backup remains available for manual recovery.
          await copyFile(file.backupFile, file.filePath);
        } else {
          await unlink(file.filePath);
        }

        file.installed = false;
      } catch (rollbackError: unknown) {
        if (file.hadOriginal) {
          preservedBackupFiles.add(file.backupFile);
        }

        rollbackErrors.push(
          `${file.filePath}: ${
            rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError)
          }`,
        );
      }
    }

    await cleanupTemporaryFiles(
      files,
      preservedBackupFiles,
    );

    const originalMessage = error instanceof Error
      ? error.message
      : String(error);

    if (rollbackErrors.length > 0) {
      const backupPaths = files
        .filter((file) => preservedBackupFiles.has(file.backupFile))
        .map((file) => file.backupFile);

      throw new Error(
        `Ingestion file transaction failed: ${originalMessage}. ` +
        `Rollback also encountered errors: ${rollbackErrors.join("; ")}. ` +
        `Recovery backups were preserved at: ${backupPaths.join(", ")}`,
      );
    }

    throw new Error(
      `Ingestion file transaction failed. Previous installed files were restored. ${originalMessage}`,
    );
  }

  // All replacements succeeded. Backups are no longer required.
  await cleanupTemporaryFiles(files);
}

function buildPendingFile(
  filePath: string,
  data: unknown,
): PendingFile {
  const suffix = `${process.pid}.${Date.now()}`;

  return {
    filePath,
    temporaryFile: `${filePath}.${suffix}.tmp`,
    backupFile: `${filePath}.${suffix}.bak`,
    data,
    hadOriginal: false,
    installed: false,
  };
}

function countBoardStatus(
  state: JobLifecycleState,
  boardId: string,
): {
  active: number;
  missing: number;
  retired: number;
} {
  const records = state.records.filter(
    (record) => record.sourceBoardId === boardId,
  );

  return {
    active: records.filter(
      (record) => record.status === "active",
    ).length,
    missing: records.filter(
      (record) => record.status === "missing",
    ).length,
    retired: records.filter(
      (record) => record.status === "retired",
    ).length,
  };
}

function countLifecycleTransitions(
  previousState: JobLifecycleState,
  nextState: JobLifecycleState,
  boardId: string,
): LifecycleTransitions {
  const previousByKey = new Map(
    previousState.records
      .filter((record) => record.sourceBoardId === boardId)
      .map((record) => [record.jobKey, record]),
  );

  let newlyMissing = 0;
  let newlyRetired = 0;

  for (const record of nextState.records) {
    if (record.sourceBoardId !== boardId) {
      continue;
    }

    const previous = previousByKey.get(record.jobKey);

    if (
      record.status === "missing" &&
      previous?.status !== "missing"
    ) {
      newlyMissing += 1;
    }

    if (
      record.status === "retired" &&
      previous?.status !== "retired"
    ) {
      newlyRetired += 1;
    }
  }

  return {
    newlyMissing,
    newlyRetired,
  };
}

async function main(): Promise<void> {
  console.log("\nMuvFwd multi-source ingestion starting...\n");

  await mkdir(OUTPUT_DIRECTORY, { recursive: true });
  await mkdir(STATE_DIRECTORY, { recursive: true });

  const nativeBoardIds = new Set(SOURCES.map((config) => config.id));
  const artifactLoad = await loadCollectionArtifact(
    COLLECTION_ARTIFACT_FILE,
    {
      maxAgeMs: ARTIFACT_MAX_AGE_HOURS * 60 * 60 * 1000,
    },
  );

  let artifactConfigs: SourceConfig[] = [];
  let skippedArtifactSources: SourceHealthSkippedSource[] = [];

  if (artifactLoad.status === "loaded" && artifactLoad.artifact) {
    const artifactBoards = buildArtifactSourceConfigs(
      artifactLoad.artifact,
      nativeBoardIds,
    );

    artifactConfigs = artifactBoards.configs;

    skippedArtifactSources = artifactLoad.artifact.sourceResults
      .filter((result) => result.status === "skipped")
      .map((result) => ({
        id: result.sourceBoardId,
        name: result.sourceBoardName,
        source: result.source,
        // Only company boards are direct. Unknown or aggregator source types
        // are reported as feeds rather than silently counted as direct boards.
        kind:
          result.sourceType === "company-board" ? "direct" : "feed",
        reason:
          result.errors
            .map((error) => error.message?.trim())
            .filter(Boolean)
            .join("; ") ||
          "Skipped by the Python collector.",
      }));

    console.log(
      `Loaded Python collection artifact: ${artifactConfigs.length} board(s), ` +
      `${artifactLoad.artifact.jobs.length} job(s), generated ` +
      `${artifactLoad.artifact.generatedAt}.`,
    );

    for (const warning of artifactBoards.warnings) {
      console.warn(`Artifact note: ${warning}`);
    }

    if (artifactBoards.errors.length > 0) {
      throw new Error(
        "Python collection artifact contains failed or partial sources that " +
        "cannot be imported safely:\n" +
        artifactBoards.errors.join("\n") +
        "\nIngestion was stopped before writing any files.",
      );
    }
  } else {
    console.warn(
      `Python collection artifact was not imported (${artifactLoad.status}): ` +
      `${artifactLoad.error ?? artifactLoad.warnings.join(" ")}`,
    );

    if (REQUIRE_COLLECTION_ARTIFACT) {
      throw new Error(
        "A usable Python collection artifact is required in this environment. " +
        "Ingestion was stopped before writing any files.",
      );
    }
  }

  const sources: readonly SourceConfig[] = [
    ...SOURCES,
    ...artifactConfigs,
  ];

  const sourceErrors = validateSourceRegistry(sources);

  if (sourceErrors.length > 0) {
    throw new Error(
      "Invalid source configuration:\n" +
      sourceErrors.join("\n"),
    );
  }

  const validBoards = new Map(
    sources.map((config) => [config.id, config]),
  );

  let lifecycleState = await readLifecycleState(validBoards);

  if (lifecycleState) {
    console.log(
      `Loaded persistent lifecycle history: ${lifecycleState.records.length} records.`,
    );
  } else {
    console.log(
      "\nNo persistent lifecycle state found. Initializing from existing snapshots...",
    );

    const previousSnapshots: Job[] = [];

    for (const config of sources) {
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

  const previousLifecycleState = lifecycleState;

  const previousFeedJobsByBoard = new Map<string, Job[]>();
  const historicalJobsByBoard = new Map<string, Job[]>();

  for (const config of sources) {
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

  for (const config of sources) {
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
      complete: result.coverage === "complete",
    }));

  if (successfulBoards.length === 0) {
    throw new Error(
      "Every employer board failed ingestion. " +
      "No ingestion datasets or lifecycle files were updated.",
    );
  }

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
  for (const config of sources) {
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

    pendingFiles.push(
      buildPendingFile(filePath, boardReport.accepted),
    );
  }

  pendingFiles.push(
    buildPendingFile(
      COMBINED_OUTPUT_FILE,
      combinedReport.accepted,
    ),
  );

  pendingFiles.push(
    buildPendingFile(
      LIFECYCLE_FILE,
      nextLifecycleState,
    ),
  );

  // Commit job snapshots and lifecycle state first. Source health is a
  // diagnostic artifact: it is built and written afterwards, and any failure
  // is logged without rolling back or blocking the published files.
  const sourceHealthOutcome = await publishThenWriteSourceHealth(
    () => writeJsonFilesAtomically(pendingFiles),
    SOURCE_HEALTH_FILE,
    () => {
      const entries = results.map((result) => {
        const config = validBoards.get(result.boardId);

        if (!config) {
          throw new Error(
            `Source result ${result.boardId} has no registry configuration.`,
          );
        }

        return buildSourceHealthEntry(
          config,
          result,
          {
            ...countBoardStatus(nextLifecycleState, result.boardId),
            ...countLifecycleTransitions(
              previousLifecycleState,
              nextLifecycleState,
              result.boardId,
            ),
          },
        );
      });

      return buildSourceHealthReport(
        entries,
        verifiedAt,
        skippedArtifactSources,
      );
    },
    {
      onError: (message) => {
        console.warn(
          `Source health report was not written: ${message}`,
        );
      },
    },
  );

  console.log("\n--- INGESTION SUMMARY ---");

  for (const result of results) {
    const currentStatus = countBoardStatus(
      nextLifecycleState,
      result.boardId,
    );

    const transitions = countLifecycleTransitions(
      previousLifecycleState,
      nextLifecycleState,
      result.boardId,
    );

    console.log(`\n${result.name} (${result.boardId}):`);
    console.log(
      `  Feed: ${
        result.error
          ? "FAILED"
          : result.updated
            ? "successful"
            : "successful (sampled empty; previous feed preserved)"
      }`,
    );
    console.log(`  Retrieved: ${result.retrieved}`);
    console.log(`  Accepted: ${result.accepted}`);
    console.log(`  Rejected: ${result.rejected}`);
    console.log(`  Duplicates: ${result.duplicates}`);
    console.log(`  Added: ${result.added}`);
    console.log(`  Updated: ${result.changed}`);
    console.log(`  Unchanged: ${result.retained}`);
    console.log(`  Currently active: ${currentStatus.active}`);
    console.log(`  Currently missing: ${currentStatus.missing}`);
    console.log(`  Newly missing: ${transitions.newlyMissing}`);
    console.log(`  Currently retired: ${currentStatus.retired}`);
    console.log(`  Newly retired: ${transitions.newlyRetired}`);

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

  const addedCount = results.reduce(
    (total, result) => total + result.added,
    0,
  );

  const updatedCount = results.reduce(
    (total, result) => total + result.changed,
    0,
  );

  const retainedCount = results.reduce(
    (total, result) => total + result.retained,
    0,
  );

  const rejectedCount = results.reduce(
    (total, result) => total + result.rejected,
    0,
  );

  console.log("\n--- OVERALL SUMMARY ---");
  console.log(`Successful boards: ${successfulBoards.length}/${sources.length}`);
  console.log(`Added jobs: ${addedCount}`);
  console.log(`Updated jobs: ${updatedCount}`);
  console.log(`Unchanged jobs: ${retainedCount}`);
  console.log(`Rejected listings: ${rejectedCount}`);
  console.log(`Active jobs: ${activeCount}`);
  console.log(`Temporarily missing jobs: ${missingCount}`);
  console.log(`Retired jobs: ${retiredCount}`);
  console.log(`Lifecycle records: ${nextLifecycleState.records.length}`);
  console.log(`Internal retained jobs: ${combinedReport.accepted.length}`);
  console.log(`Lifecycle state: ${LIFECYCLE_FILE}`);
  console.log(`Combined dataset: ${COMBINED_OUTPUT_FILE}`);
  console.log(
    sourceHealthOutcome.written
      ? `Source health: ${SOURCE_HEALTH_FILE}`
      : `Source health: not written (${sourceHealthOutcome.error})`,
  );

  const failedSources = results.filter(
    (result) => !result.updated && Boolean(result.error),
  );

  if (failedSources.length > 0) {
    console.error(
      `\nIngestion completed with ${failedSources.length} failed board(s).`,
    );

    console.error(
      "The public publishing step must not run for this refresh.",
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
