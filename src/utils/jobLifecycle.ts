
import type { Job } from "../types/job.js";
import type {
  JobLifecycleRecord,
  JobLifecycleState,
} from "../types/jobLifecycle.js";

export const LIFECYCLE_POLICY = {
  missesBeforeRetirement: 3,
  retirementGracePeriodDays: 14,
} as const;

export interface SuccessfulBoard {
  id: string;
  source: Job["source"];

  // A sampled board only proves that the returned jobs exist. It cannot prove
  // that an absent job is gone, so sampled absence must not increment misses.
  // Native connector boards and fully-read artifact boards default to complete.
  complete?: boolean;
}

function parseTimestamp(value: string, field: string): number {
  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    throw new Error(`Invalid lifecycle timestamp: ${field}.`);
  }

  return timestamp;
}

function assertTimestampOrder(
  earlier: string,
  later: string,
  description: string,
): void {
  if (
    parseTimestamp(earlier, description) >
    parseTimestamp(later, description)
  ) {
    throw new Error(
      `Lifecycle timestamp order is invalid: ${description}.`,
    );
  }
}

function daysBetween(start: string, end: string): number {
  const startTime = parseTimestamp(start, "start");
  const endTime = parseTimestamp(end, "end");

  return Math.floor(
    (endTime - startTime) / (1000 * 60 * 60 * 24),
  );
}

function validateExistingRecord(
  record: JobLifecycleRecord,
  verifiedAt: string,
): void {
  if (
    !record.jobKey ||
    !record.sourceBoardId ||
    !record.externalId ||
    !Number.isInteger(record.consecutiveMisses) ||
    record.consecutiveMisses < 0
  ) {
    throw new Error(
      `Invalid lifecycle record: ${record.jobKey || "unknown identity"}.`,
    );
  }

  if (
    record.jobKey !== createJobKey(record.lastKnownJob) ||
    record.source !== record.lastKnownJob.source ||
    record.sourceBoardId !== record.lastKnownJob.sourceBoardId ||
    record.externalId !== record.lastKnownJob.externalId
  ) {
    throw new Error(
      `Inconsistent lifecycle identity: ${record.jobKey}.`,
    );
  }

  assertTimestampOrder(
    record.firstSeenAt,
    record.lastSeenAt,
    `${record.jobKey}: firstSeenAt and lastSeenAt`,
  );

  assertTimestampOrder(
    record.lastSeenAt,
    verifiedAt,
    `${record.jobKey}: lastSeenAt and current refresh`,
  );

  if (
    record.lastKnownJob.firstSeenAt !== record.firstSeenAt
  ) {
    throw new Error(
      `Original discovery timestamp mismatch: ${record.jobKey}.`,
    );
  }

  if (record.status === "active") {
    if (
      record.consecutiveMisses !== 0 ||
      record.firstMissingAt !== undefined ||
      record.lastMissingAt !== undefined ||
      record.retiredAt !== undefined
    ) {
      throw new Error(
        `Active lifecycle record contains missing or retirement state: ${record.jobKey}.`,
      );
    }

    return;
  }

  if (
    record.consecutiveMisses < 1 ||
    !record.firstMissingAt ||
    !record.lastMissingAt
  ) {
    throw new Error(
      `Missing lifecycle record has incomplete absence history: ${record.jobKey}.`,
    );
  }

  assertTimestampOrder(
    record.lastSeenAt,
    record.firstMissingAt,
    `${record.jobKey}: lastSeenAt and firstMissingAt`,
  );

  assertTimestampOrder(
    record.firstMissingAt,
    record.lastMissingAt,
    `${record.jobKey}: firstMissingAt and lastMissingAt`,
  );

  assertTimestampOrder(
    record.lastMissingAt,
    verifiedAt,
    `${record.jobKey}: lastMissingAt and current refresh`,
  );

  const gracePeriodElapsed =
    daysBetween(record.firstMissingAt, verifiedAt) >=
    LIFECYCLE_POLICY.retirementGracePeriodDays;

  const retirementThresholdReached =
    record.consecutiveMisses >=
    LIFECYCLE_POLICY.missesBeforeRetirement;

  if (record.status === "missing") {
    if (record.retiredAt !== undefined) {
      throw new Error(
        `Missing lifecycle record contains a retirement timestamp: ${record.jobKey}.`,
      );
    }

    // A missing record may legitimately have reached both retirement
    // conditions between successful refreshes. Do not reject it here.
    // The next successful observation will determine whether it should
    // be retired or reactivated.
    return;
  }

  if (record.status === "retired") {
    if (
      !record.retiredAt ||
      !retirementThresholdReached ||
      !gracePeriodElapsed
    ) {
      throw new Error(
        `Retired lifecycle record does not satisfy retirement policy: ${record.jobKey}.`,
      );
    }

    assertTimestampOrder(
      record.firstMissingAt,
      record.retiredAt,
      `${record.jobKey}: firstMissingAt and retiredAt`,
    );

    assertTimestampOrder(
      record.retiredAt,
      verifiedAt,
      `${record.jobKey}: retiredAt and current refresh`,
    );

    return;
  }

  throw new Error(
    `Unknown lifecycle status: ${String(record.status)}.`,
  );
}

export function createJobKey(job: Job): string {
  if (
    !job.sourceBoardId ||
    !job.sourceBoardId.trim() ||
    !job.externalId ||
    !job.externalId.trim()
  ) {
    throw new Error(
      `Cannot create lifecycle key without a valid board ID and external ID: ${job.company} - ${job.title}`,
    );
  }

  return `${job.source}:${job.sourceBoardId}:${job.externalId}`;
}

function createLifecycleRecord(
  job: Job,
  lastSeenAt: string,
): JobLifecycleRecord {
  parseTimestamp(job.firstSeenAt, "job.firstSeenAt");

  assertTimestampOrder(
    job.firstSeenAt,
    lastSeenAt,
    `${createJobKey(job)}: firstSeenAt and lastSeenAt`,
  );

  return {
    jobKey: createJobKey(job),
    source: job.source,
    sourceBoardId: job.sourceBoardId!,
    externalId: job.externalId,
    status: "active",
    firstSeenAt: job.firstSeenAt,
    lastSeenAt,
    consecutiveMisses: 0,
    lastKnownJob: job,
  };
}

export function createInitialJobLifecycleState(
  jobs: Job[],
  updatedAt: string,
): JobLifecycleState {
  parseTimestamp(updatedAt, "updatedAt");

  const records = new Map<string, JobLifecycleRecord>();

  for (const job of jobs) {
    const record = createLifecycleRecord(
      job,
      job.lastVerifiedAt || job.firstSeenAt,
    );

    if (records.has(record.jobKey)) {
      throw new Error(
        `Duplicate job while initializing lifecycle state: ${record.jobKey}`,
      );
    }

    records.set(record.jobKey, record);
  }

  return {
    version: 1,
    updatedAt,
    records: Array.from(records.values()),
  };
}

export function reconcileJobLifecycle(
  previousState: JobLifecycleState,
  successfullyFetchedJobs: Job[],
  successfulBoards: SuccessfulBoard[],
  verifiedAt: string,
): JobLifecycleState {
  const verifiedTime = parseTimestamp(
    verifiedAt,
    "verifiedAt",
  );

  const previousUpdatedTime = parseTimestamp(
    previousState.updatedAt,
    "previousState.updatedAt",
  );

  if (verifiedTime < previousUpdatedTime) {
    throw new Error(
      "Lifecycle refresh timestamp is older than the previous state. " +
      "Reconciliation was stopped to prevent timestamp regression.",
    );
  }

  const boardsById = new Map(
    successfulBoards.map((board) => {
      if (!board.id || !board.id.trim()) {
        throw new Error(
          "A successful board is missing its identity.",
        );
      }

      return [board.id, board];
    }),
  );

  if (boardsById.size !== successfulBoards.length) {
    throw new Error(
      "Duplicate successful board IDs supplied to lifecycle reconciliation.",
    );
  }

  const fetchedJobs = new Map<string, Job>();

  for (const job of successfullyFetchedJobs) {
    if (!job.sourceBoardId) {
      throw new Error(
        `Fetched job is missing sourceBoardId: ${job.company} - ${job.title}`,
      );
    }

    const board = boardsById.get(job.sourceBoardId);

    if (!board) {
      throw new Error(
        `Fetched job belongs to an unverified board: ${job.sourceBoardId}`,
      );
    }

    if (job.source !== board.source) {
      throw new Error(
        `Source mismatch for ${job.company} - ${job.title}. ` +
        `Expected ${board.source}, received ${job.source}.`,
      );
    }

    const key = createJobKey(job);

    if (fetchedJobs.has(key)) {
      throw new Error(`Duplicate lifecycle job key: ${key}`);
    }

    parseTimestamp(job.firstSeenAt, `${key}: firstSeenAt`);

    assertTimestampOrder(
      job.firstSeenAt,
      verifiedAt,
      `${key}: firstSeenAt and verifiedAt`,
    );

    fetchedJobs.set(key, job);
  }

  const records = new Map<string, JobLifecycleRecord>();

  for (const record of previousState.records) {
    if (records.has(record.jobKey)) {
      throw new Error(
        `Duplicate job in existing lifecycle state: ${record.jobKey}`,
      );
    }

    validateExistingRecord(record, verifiedAt);

    records.set(record.jobKey, record);
  }

  for (const [jobKey, record] of records) {
    const board = boardsById.get(record.sourceBoardId);

    // An unsuccessful board must not accumulate missing observations.
    if (!board) {
      continue;
    }

    if (record.source !== board.source) {
      throw new Error(
        `Lifecycle source mismatch for board ${record.sourceBoardId}.`,
      );
    }

    const currentJob = fetchedJobs.get(jobKey);

    if (currentJob) {
      const reactivatedJob: Job = {
        ...currentJob,
        firstSeenAt: record.firstSeenAt,
      };

      records.set(jobKey, {
        ...record,
        status: "active",
        lastSeenAt: verifiedAt,
        consecutiveMisses: 0,
        firstMissingAt: undefined,
        lastMissingAt: undefined,
        retiredAt: undefined,
        lastKnownJob: reactivatedJob,
      });

      fetchedJobs.delete(jobKey);
      continue;
    }

    // A sampled board never proves absence. Keep the last observation without
    // accumulating misses or retiring anything.
    if (board.complete === false) {
      continue;
    }

    const consecutiveMisses = record.consecutiveMisses + 1;
    const firstMissingAt =
      record.firstMissingAt ?? verifiedAt;

    const gracePeriodElapsed =
      daysBetween(firstMissingAt, verifiedAt) >=
      LIFECYCLE_POLICY.retirementGracePeriodDays;

    const shouldRetire =
      consecutiveMisses >=
        LIFECYCLE_POLICY.missesBeforeRetirement &&
      gracePeriodElapsed;

    records.set(jobKey, {
      ...record,
      status: shouldRetire ? "retired" : "missing",
      consecutiveMisses,
      firstMissingAt,
      lastMissingAt: verifiedAt,
      retiredAt: shouldRetire
        ? record.retiredAt ?? verifiedAt
        : undefined,
    });
  }

  for (const job of fetchedJobs.values()) {
    const record = createLifecycleRecord(job, verifiedAt);
    records.set(record.jobKey, record);
  }

  return {
    version: 1,
    updatedAt: verifiedAt,
    records: Array.from(records.values()),
  };
}
