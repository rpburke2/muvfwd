/**
 * Read-only feed-delivery measurements and projections.
 *
 * The public feed is a single static JSON document, so every visitor downloads
 * the whole file. This module measures the current payload with gzip and
 * Brotli using Node's built-in zlib, then projects transfer size at higher job
 * volumes. Projections are explicitly labeled and are never presented as
 * measurements.
 */

import { brotliCompressSync, gzipSync } from "node:zlib";

export const FEED_AUDIT_SCHEMA_VERSION = 1 as const;
export const FEED_PROJECTION_TARGETS = [6_000, 8_500, 10_000] as const;

export interface FeedDeliveryMeasurement {
  jobCount: number;
  rawBytes: number;
  gzipBytes: number;
  brotliBytes: number;
  bytesPerJob: number;
  gzipBytesPerJob: number;
  brotliBytesPerJob: number;
}

export interface FeedDeliveryProjection {
  label: "projection";
  jobs: number;
  rawBytes: number;
  gzipBytes: number;
  brotliBytes: number;
  assumption: string;
}

export interface FeedDeliveryAudit {
  schemaVersion: typeof FEED_AUDIT_SCHEMA_VERSION;
  sourceFile: string;
  basis: "measured";
  measurement: FeedDeliveryMeasurement;
  projections: FeedDeliveryProjection[];
}

export const PROJECTION_ASSUMPTION =
  "assumes the current average raw, gzip, and Brotli bytes per job remain constant";

function roundBytesPerJob(bytes: number, jobs: number): number {
  return jobs > 0 ? Math.round((bytes / jobs) * 100) / 100 : 0;
}

/**
 * Measure one serialized feed payload. `raw` must be the exact text that the
 * server would deliver, not a re-serialization of parsed jobs.
 */
export function measureFeedDelivery(
  raw: string,
  jobCount: number,
): FeedDeliveryMeasurement {
  if (!Number.isInteger(jobCount) || jobCount < 0) {
    throw new Error("Feed job count must be a non-negative integer.");
  }

  const payload = Buffer.from(raw, "utf8");
  const rawBytes = payload.byteLength;
  const gzipBytes = gzipSync(payload).byteLength;
  const brotliBytes = brotliCompressSync(payload).byteLength;

  return {
    jobCount,
    rawBytes,
    gzipBytes,
    brotliBytes,
    bytesPerJob: roundBytesPerJob(rawBytes, jobCount),
    gzipBytesPerJob: roundBytesPerJob(gzipBytes, jobCount),
    brotliBytesPerJob: roundBytesPerJob(brotliBytes, jobCount),
  };
}

/**
 * Project delivery size at each target. Values are scaled with the measured
 * per-job average and rounded to whole bytes.
 */
export function projectFeedDelivery(
  measurement: FeedDeliveryMeasurement,
  targets: readonly number[] = FEED_PROJECTION_TARGETS,
): FeedDeliveryProjection[] {
  return targets.map((jobs) => {
    if (!Number.isInteger(jobs) || jobs < 0) {
      throw new Error("Projection targets must be non-negative integers.");
    }

    return {
      label: "projection",
      jobs,
      rawBytes: Math.round(measurement.bytesPerJob * jobs),
      gzipBytes: Math.round(measurement.gzipBytesPerJob * jobs),
      brotliBytes: Math.round(measurement.brotliBytesPerJob * jobs),
      assumption: PROJECTION_ASSUMPTION,
    };
  });
}

export function buildFeedDeliveryAudit(
  sourceFile: string,
  raw: string,
  jobCount: number,
  targets: readonly number[] = FEED_PROJECTION_TARGETS,
): FeedDeliveryAudit {
  const measurement = measureFeedDelivery(raw, jobCount);

  return {
    schemaVersion: FEED_AUDIT_SCHEMA_VERSION,
    sourceFile,
    basis: "measured",
    measurement,
    projections: projectFeedDelivery(measurement, targets),
  };
}

/**
 * Format byte counts with decimal units (1 KB = 1,000 bytes). Network transfer
 * sizes are conventionally decimal; binary 1,024-byte units are not implied.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000) {
    return `${bytes} B`;
  }

  const units = ["KB", "MB", "GB"];
  let value = bytes / 1_000;
  let unit = 0;

  while (value >= 1_000 && unit < units.length - 1) {
    value /= 1_000;
    unit += 1;
  }

  return `${value.toFixed(1)} ${units[unit]}`;
}
