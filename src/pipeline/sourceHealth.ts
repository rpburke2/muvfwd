/**
 * Build and write a versioned per-source health report from one ingestion run.
 *
 * The report is derived from the same `SourceResult` records that drive
 * lifecycle reconciliation, so it cannot describe a different run than the one
 * that produced the job data. Direct employer boards and multi-company feeds
 * are reported separately, and failed sources retain their error message.
 *
 * Report writing is diagnostic only: it runs after the job/lifecycle
 * transaction has committed, and any report failure is reported without
 * throwing so it can never block or roll back publishing.
 */

import {
  mkdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";

import type {
  SourceConfig,
  SourceCoverage,
  SourceKind,
} from "./sourceConfig.js";

export const SOURCE_HEALTH_SCHEMA_VERSION = 1 as const;

export interface SourceHealthEntry {
  id: string;
  name: string;
  source: string;
  kind: SourceKind;
  status: "success" | "failed";
  coverage: SourceCoverage;
  retrieved: number;
  accepted: number;
  rejected: number;
  duplicates: number;
  added: number;
  changed: number;
  retained: number;
  active: number;
  missing: number;
  retired: number;
  newlyMissing: number;
  newlyRetired: number;
  error?: string;
}

/**
 * An optional source the collector intentionally skipped (for example when its
 * credentials are absent). These are listed separately and are not counted in
 * the direct-board or feed totals.
 */
export interface SourceHealthSkippedSource {
  id: string;
  name: string;
  source: string;
  kind: SourceKind;
  reason: string;
}

export interface SourceHealthSummary {
  totalSources: number;
  directBoards: number;
  feeds: number;
  successful: number;
  failed: number;
  skippedSources: number;
}

export interface SourceHealthReport {
  schemaVersion: typeof SOURCE_HEALTH_SCHEMA_VERSION;
  generatedAt: string;
  summary: SourceHealthSummary;
  sources: SourceHealthEntry[];
  skippedSources: SourceHealthSkippedSource[];
}

export interface SourceHealthResultInput {
  boardId: string;
  updated: boolean;
  coverage: SourceCoverage;
  retrieved: number;
  accepted: number;
  rejected: number;
  duplicates: number;
  added: number;
  changed: number;
  retained: number;
  error?: string;
}

export interface SourceHealthLifecycleCounts {
  active: number;
  missing: number;
  retired: number;
  newlyMissing: number;
  newlyRetired: number;
}

/**
 * Classify a source for reporting. Native connector boards and artifact
 * company boards are employer boards; multi-company job boards and aggregators
 * are feeds. Unknown configurations are rejected instead of being silently
 * counted as direct boards.
 */
export function sourceKind(config: SourceConfig): SourceKind {
  if (config.boardKind !== "direct" && config.boardKind !== "feed") {
    throw new Error(
      `Source ${config.id || "(unknown)"} has no valid boardKind.`,
    );
  }

  return config.boardKind;
}

/**
 * Build one health entry from a registry config and its ingestion result.
 *
 * A healthy empty observation (for example a sampled feed that returned no
 * jobs without an error) is a success, not a failure. Only a recorded source
 * error marks the entry failed.
 */
export function buildSourceHealthEntry(
  config: SourceConfig,
  result: SourceHealthResultInput,
  counts: SourceHealthLifecycleCounts,
): SourceHealthEntry {
  if (result.boardId !== config.id) {
    throw new Error(
      `Source health result ${result.boardId} does not match ` +
      `registry config ${config.id}.`,
    );
  }

  return {
    id: config.id,
    name: config.name,
    source: config.source,
    kind: sourceKind(config),
    status: result.error ? "failed" : "success",
    coverage: result.coverage,
    retrieved: result.retrieved,
    accepted: result.accepted,
    rejected: result.rejected,
    duplicates: result.duplicates,
    added: result.added,
    changed: result.changed,
    retained: result.retained,
    active: counts.active,
    missing: counts.missing,
    retired: counts.retired,
    newlyMissing: counts.newlyMissing,
    newlyRetired: counts.newlyRetired,
    ...(result.error ? { error: result.error } : {}),
  };
}

/**
 * Assemble the report in registry order so repeated runs over the same
 * registry and results produce the same document.
 */
export function buildSourceHealthReport(
  entries: readonly SourceHealthEntry[],
  generatedAt: string,
  skippedSources: readonly SourceHealthSkippedSource[] = [],
): SourceHealthReport {
  const seen = new Set<string>();

  for (const entry of entries) {
    if (!entry.id.trim()) {
      throw new Error("Source health entry has an empty board ID.");
    }

    if (seen.has(entry.id)) {
      throw new Error(
        `Source health entry has a duplicate board ID: ${entry.id}.`,
      );
    }

    seen.add(entry.id);
  }

  const directBoards = entries.filter(
    (entry) => entry.kind === "direct",
  ).length;

  return {
    schemaVersion: SOURCE_HEALTH_SCHEMA_VERSION,
    generatedAt,
    summary: {
      totalSources: entries.length,
      directBoards,
      feeds: entries.length - directBoards,
      successful: entries.filter(
        (entry) => entry.status === "success",
      ).length,
      failed: entries.filter(
        (entry) => entry.status === "failed",
      ).length,
      skippedSources: skippedSources.length,
    },
    sources: entries.map((entry) => ({ ...entry })),
    skippedSources: skippedSources.map((source) => ({ ...source })),
  };
}

async function writeReportAtomically(
  filePath: string,
  report: SourceHealthReport,
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });

  const suffix = `${process.pid}.${Date.now()}`;
  const temporaryFile = `${filePath}.${suffix}.tmp`;

  try {
    await writeFile(
      temporaryFile,
      JSON.stringify(report, null, 2),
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

/**
 * Run the job/lifecycle publish transaction first, then write source health.
 *
 * Publish errors propagate exactly as before so existing atomic rollback
 * behavior is unchanged. Once publishing succeeds, source-health failures are
 * contained and reported through the returned outcome instead of throwing.
 */
export async function publishThenWriteSourceHealth(
  publish: () => Promise<void>,
  filePath: string,
  buildReport: () => SourceHealthReport,
  options: {
    onError?: (message: string) => void;
  } = {},
): Promise<{ written: boolean; error?: string }> {
  await publish();
  return writeSourceHealthAfterPublish(filePath, buildReport, options);
}

/**
 * Build and atomically write the source-health report after job/lifecycle
 * outputs have already been committed. This function never throws: a
 * diagnostic failure is returned and forwarded to `onError` without disturbing
 * the published files.
 */
export async function writeSourceHealthAfterPublish(
  filePath: string,
  buildReport: () => SourceHealthReport,
  options: {
    onError?: (message: string) => void;
  } = {},
): Promise<{ written: boolean; error?: string }> {
  try {
    const report = buildReport();
    await writeReportAtomically(filePath, report);
    return { written: true };
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : String(error);

    try {
      options.onError?.(message);
    } catch {
      // A logging failure must not turn a diagnostic failure into a fatal one.
    }

    return { written: false, error: message };
  }
}
