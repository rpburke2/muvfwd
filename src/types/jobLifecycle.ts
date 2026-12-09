
import type { Job, JobSource } from "./job.js";

export type JobLifecycleStatus =
  | "active"
  | "missing"
  | "retired";

export interface JobLifecycleRecord {
  /** Stable identity across ingestion refreshes. */
  jobKey: string;

  source: JobSource;
  sourceBoardId: string;
  externalId: string;

  status: JobLifecycleStatus;

  /** Original discovery timestamp; never reset on reactivation. */
  firstSeenAt: string;

  /** Most recent successful observation from the source. */
  lastSeenAt: string;

  /**
   * Number of consecutive successful refreshes of this board
   * in which this listing was absent.
   *
   * Failed board refreshes must not increment this value.
   */
  consecutiveMisses: number;

  /** First successful refresh at which the listing was absent. */
  firstMissingAt?: string;

  /** Most recent successful refresh at which the listing was absent. */
  lastMissingAt?: string;

  /** Timestamp at which the retirement policy was satisfied. */
  retiredAt?: string;

  /**
   * Last known validated listing.
   * Retained for recovery and historical reference.
   */
  lastKnownJob: Job;
}

export interface JobLifecycleState {
  /** Increment only when a deliberate lifecycle schema migration occurs. */
  version: 1;

  /** Timestamp of the most recent successful lifecycle reconciliation. */
  updatedAt: string;

  records: JobLifecycleRecord[];
}
