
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
}

export function createJobKey(job: Job): string {
  if (
    !job.sourceBoardId ||
    !job.sourceBoardId.trim() ||
    !job.externalId.trim()
  ) {
    throw new Error(
      `Cannot create lifecycle key without a valid board ID and external ID: ${job.company} - ${job.title}`,
    );
  }

  return `${job.source}:${job.sourceBoardId}:${job.externalId}`;
}

function daysBetween(start: string, end: string): number {
  const startTime = Date.parse(start);
  const endTime = Date.parse(end);

  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
    return 0;
  }

  return Math.floor(
    (endTime - startTime) / (1000 * 60 * 60 * 24),
  );
}

function createLifecycleRecord(
  job: Job,
  lastSeenAt: string,
): JobLifecycleRecord {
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
  const boardsById = new Map(
    successfulBoards.map((board) => [board.id, board]),
  );

  if (boardsById.size !== successfulBoards.length) {
    throw new Error("Duplicate successful board IDs supplied to lifecycle reconciliation.");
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

    fetchedJobs.set(key, job);
  }

  const records = new Map<string, JobLifecycleRecord>();

  for (const record of previousState.records) {
    if (records.has(record.jobKey)) {
      throw new Error(
        `Duplicate job in existing lifecycle state: ${record.jobKey}`,
      );
    }

    if (
      record.jobKey !== createJobKey(record.lastKnownJob) ||
      record.source !== record.lastKnownJob.source ||
      record.sourceBoardId !== record.lastKnownJob.sourceBoardId ||
      record.externalId !== record.lastKnownJob.externalId
    ) {
      throw new Error(
        `Inconsistent lifecycle identity: ${record.jobKey}`,
      );
    }

    records.set(record.jobKey, record);
  }

  for (const [jobKey, record] of records) {
    const board = boardsById.get(record.sourceBoardId);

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
      records.set(jobKey, {
        ...record,
        status: "active",
        lastSeenAt: verifiedAt,
        consecutiveMisses: 0,
        firstMissingAt: undefined,
        lastMissingAt: undefined,
        retiredAt: undefined,
        lastKnownJob: currentJob,
      });

      fetchedJobs.delete(jobKey);
      continue;
    }

    const consecutiveMisses = record.consecutiveMisses + 1;
    const firstMissingAt = record.firstMissingAt ?? verifiedAt;

    const gracePeriodElapsed =
      daysBetween(firstMissingAt, verifiedAt) >=
      LIFECYCLE_POLICY.retirementGracePeriodDays;

    const shouldRetire =
      consecutiveMisses >= LIFECYCLE_POLICY.missesBeforeRetirement &&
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
