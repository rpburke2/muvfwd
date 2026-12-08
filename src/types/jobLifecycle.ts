
import type { Job, JobSource } from "./job.js";

export type JobLifecycleStatus =
  | "active"
  | "missing"
  | "retired";

export interface JobLifecycleRecord {
  // Stable identity across refreshes.
  jobKey: string;

  source: JobSource;
  sourceBoardId: string;
  externalId: string;

  status: JobLifecycleStatus;

  // Original discovery date.
  firstSeenAt: string;

  // Most recent successful observation.
  lastSeenAt: string;

  // Consecutive successful source refreshes
  // in which this listing was absent.
  consecutiveMisses: number;

  firstMissingAt?: string;
  lastMissingAt?: string;
  retiredAt?: string;

  // Retain the last known listing for recovery
  // and historical reference.
  lastKnownJob: Job;
}

export interface JobLifecycleState {
  version: 1;
  updatedAt: string;
  records: JobLifecycleRecord[];
}
