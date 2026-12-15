/**
 * Source compliance registry.
 *
 * `config/source-compliance.json` is the single written record of which
 * providers MuvFwd may collect and publish. Both pipelines enforce it:
 *
 * - the Python collector refuses to fetch a board that is not approved;
 * - the TypeScript registry validation and artifact import reject it;
 * - publishing filters out any record whose source is not approved.
 *
 * The default is deny: a source with no entry is unreviewed and is rejected.
 * Attribution is recorded here for documentation, but it never substitutes for
 * permission.
 */

import { readFileSync } from "node:fs";

import type { Job } from "../types/job.js";

export type SourceComplianceStatus =
  | "approved"
  | "prohibited"
  | "unresolved";

export interface SourceComplianceRecord {
  displayName: string;
  status: SourceComplianceStatus;
  decision: string;
  thirdPartyCollection: string;
  republication: string;
  attributionRequired: boolean;
  attributionLabel?: string;
  termsUrl: string;
  evidence: string;
  applicationLinkPolicy: string;
  reviewedAt: string | null;
  reviewNotes?: string;
  removedAt?: string;
}

export interface SourceEligibilityPartition {
  jobs: Job[];
  excluded: Array<{
    source: string;
    displayName: string;
    status: SourceComplianceStatus;
    count: number;
  }>;
  unreviewedSources: string[];
}

const REGISTRY_PATH = new URL(
  "../../config/source-compliance.json",
  import.meta.url,
);

const STATUSES = new Set<SourceComplianceStatus>([
  "approved",
  "prohibited",
  "unresolved",
]);

let cachedRegistry: ReadonlyMap<string, SourceComplianceRecord> | null =
  null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function requireString(
  value: unknown,
  label: string,
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(
      `Source compliance registry is invalid: ${label} must be a non-empty string.`,
    );
  }

  return value.trim();
}

function parseRecord(
  source: string,
  value: unknown,
): SourceComplianceRecord {
  if (!isRecord(value)) {
    throw new Error(
      `Source compliance registry is invalid: ${source} must be an object.`,
    );
  }

  const status = value.status;

  if (
    typeof status !== "string" ||
    !STATUSES.has(status as SourceComplianceStatus)
  ) {
    throw new Error(
      `Source compliance registry is invalid: ${source}.status must be one of ` +
      "approved, prohibited, unresolved.",
    );
  }

  if (typeof value.attributionRequired !== "boolean") {
    throw new Error(
      `Source compliance registry is invalid: ${source}.attributionRequired ` +
      "must be a boolean.",
    );
  }

  const attributionLabel =
    value.attributionLabel === undefined
      ? undefined
      : requireString(
          value.attributionLabel,
          `${source}.attributionLabel`,
        );

  if (value.attributionRequired && !attributionLabel) {
    throw new Error(
      `Source compliance registry is invalid: ${source} requires attribution ` +
      "but has no attributionLabel.",
    );
  }

  return {
    displayName: requireString(value.displayName, `${source}.displayName`),
    status: status as SourceComplianceStatus,
    decision: requireString(value.decision, `${source}.decision`),
    thirdPartyCollection: requireString(
      value.thirdPartyCollection,
      `${source}.thirdPartyCollection`,
    ),
    republication: requireString(
      value.republication,
      `${source}.republication`,
    ),
    attributionRequired: value.attributionRequired,
    attributionLabel,
    termsUrl: requireString(value.termsUrl, `${source}.termsUrl`),
    evidence: requireString(value.evidence, `${source}.evidence`),
    applicationLinkPolicy: requireString(
      value.applicationLinkPolicy,
      `${source}.applicationLinkPolicy`,
    ),
    reviewedAt:
      value.reviewedAt === null
        ? null
        : requireString(value.reviewedAt, `${source}.reviewedAt`),
    reviewNotes:
      value.reviewNotes === undefined
        ? undefined
        : requireString(value.reviewNotes, `${source}.reviewNotes`),
    removedAt:
      value.removedAt === undefined
        ? undefined
        : requireString(value.removedAt, `${source}.removedAt`),
  };
}

/**
 * Load and structurally validate the compliance registry. A damaged or missing
 * registry fails closed instead of silently approving every source.
 */
export function loadSourceComplianceRegistry(): ReadonlyMap<
  string,
  SourceComplianceRecord
> {
  if (cachedRegistry) return cachedRegistry;

  let raw: string;

  try {
    raw = readFileSync(REGISTRY_PATH, "utf-8");
  } catch (error: unknown) {
    throw new Error(
      "Source compliance registry could not be read at " +
      `${REGISTRY_PATH.pathname}: ` +
      (error instanceof Error ? error.message : String(error)) +
      ". Every source is treated as unreviewed until this is fixed.",
    );
  }

  let payload: unknown;

  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error(
      "Source compliance registry contains invalid JSON. " +
      "Every source is treated as unreviewed until this is fixed.",
    );
  }

  if (!isRecord(payload) || !isRecord(payload.sources)) {
    throw new Error(
      "Source compliance registry must contain a sources object. " +
      "Every source is treated as unreviewed until this is fixed.",
    );
  }

  const registry = new Map<string, SourceComplianceRecord>();

  for (const [source, value] of Object.entries(payload.sources)) {
    const key = source.trim().toLowerCase();

    if (!key || key !== source) {
      throw new Error(
        `Source compliance registry is invalid: source key ${JSON.stringify(
          source,
        )} must be a lowercase identifier.`,
      );
    }

    registry.set(key, parseRecord(key, value));
  }

  cachedRegistry = registry;
  return registry;
}

export function getSourceCompliance(
  source: string,
): SourceComplianceRecord | undefined {
  return loadSourceComplianceRegistry().get(source);
}

export function isApprovedSource(source: string): boolean {
  return getSourceCompliance(source)?.status === "approved";
}

/**
 * Return the reason a source may not be collected or published, or null when
 * it has an approved compliance record.
 */
export function getSourceEligibilityError(
  source: string,
): string | null {
  const record = getSourceCompliance(source);

  if (!record) {
    return (
      `source "${source}" has no documented compliance review; add it to ` +
      "config/source-compliance.json with evidence before activation."
    );
  }

  if (record.status === "prohibited") {
    return (
      `source "${source}" is prohibited by its published terms ` +
      `(${record.termsUrl}); it must not be collected or published.`
    );
  }

  if (record.status === "unresolved") {
    return (
      `source "${source}" has an unresolved compliance status; permission ` +
      "must be established before collection or publication."
    );
  }

  return null;
}

/**
 * Split jobs into publishable and non-publishable sets.
 *
 * Prohibited and unresolved sources are removed. Sources with no registry
 * entry are reported separately so the caller can fail closed: an unreviewed
 * provider is a configuration error, not a source to drop quietly.
 */
export function partitionJobsBySourceEligibility(
  jobs: readonly Job[],
): SourceEligibilityPartition {
  const excludedCounts = new Map<
    string,
    { displayName: string; status: SourceComplianceStatus; count: number }
  >();
  const unreviewedSources = new Set<string>();
  const eligible: Job[] = [];

  for (const job of jobs) {
    const record = getSourceCompliance(job.source);

    if (!record) {
      unreviewedSources.add(job.source);
      continue;
    }

    if (record.status !== "approved") {
      const current = excludedCounts.get(job.source);

      excludedCounts.set(job.source, {
        displayName: record.displayName,
        status: record.status,
        count: (current?.count ?? 0) + 1,
      });
      continue;
    }

    eligible.push(job);
  }

  return {
    jobs: eligible,
    excluded: [...excludedCounts.entries()]
      .map(([source, value]) => ({ source, ...value }))
      .sort((left, right) => left.source.localeCompare(right.source)),
    unreviewedSources: [...unreviewedSources].sort(),
  };
}
