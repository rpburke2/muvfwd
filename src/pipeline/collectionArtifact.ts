/**
 * Adapter for the standalone Python collector's versioned collection artifact.
 *
 * Python owns external collection only. This module validates the hand-off
 * contract and maps artifact records into the existing TypeScript `Job` model.
 * All downstream validation, relevance classification, lifecycle handling, and
 * publishing remain in the existing TypeScript pipeline.
 */

import { readFile } from "node:fs/promises";

import type { Job, JobSource } from "../types/job.js";

import {
  isKnownJobSource,
  type SourceConfig,
} from "./sourceConfig.js";

import { getSourceEligibilityError } from "./sourceCompliance.js";

export const ARTIFACT_SCHEMA_VERSION = 1;
export const DEFAULT_ARTIFACT_MAX_AGE_MS = 48 * 60 * 60 * 1000;

export type ArtifactSourceStatus =
  | "success"
  | "empty"
  | "partial"
  | "failed"
  | "skipped";

export interface ArtifactError {
  scope?: string;
  type?: string;
  message?: string;
}

export interface ArtifactSourceResult {
  source: string;
  sourceBoardId: string;
  sourceBoardName: string;
  sourceType: string;
  rank: number;
  fullCoverage: boolean;
  status: ArtifactSourceStatus;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  fetchedCount: number;
  jobCount: number;
  errors: ArtifactError[];
  warnings: string[];
}

export interface ArtifactJob {
  externalId: string;
  source: string;
  sourceBoardId: string;
  sourceBoardName: string;
  title: string;
  company: string;
  url: string;
  applicationUrl: string;
  location: string;
  workplaceType: string | null;
  employmentType: string | null;
  description: string;
  postedAt: string | null;
  updatedAt: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  department: string | null;
  tags: string[];
  raw: Record<string, unknown>;
}

export interface CollectionArtifact {
  schemaVersion: number;
  artifactType: "collection";
  collector: {
    name: string;
    version: string;
  };
  generatedAt: string;
  startedAt: string;
  finishedAt: string;
  sourceResults: ArtifactSourceResult[];
  jobs: ArtifactJob[];
}

export type ArtifactLoadStatus =
  | "loaded"
  | "missing"
  | "invalid"
  | "stale";

export interface ArtifactLoadResult {
  status: ArtifactLoadStatus;
  artifact: CollectionArtifact | null;
  error?: string;
  warnings: string[];
}

export interface ArtifactSourceConfigResult {
  configs: SourceConfig[];
  warnings: string[];
  /**
   * Failed or partial source results that cannot be mapped safely. These must
   * stop ingestion; a warning would let a broken collection look successful.
   */
  errors: string[];
}

const TIMESTAMP_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

const SOURCE_STATUSES = new Set<ArtifactSourceStatus>([
  "success",
  "empty",
  "partial",
  "failed",
  "skipped",
]);

const REQUIRED_SOURCE_RESULT_FIELDS = [
  "source",
  "sourceBoardId",
  "sourceBoardName",
  "sourceType",
  "rank",
  "fullCoverage",
  "status",
  "startedAt",
  "finishedAt",
  "durationMs",
  "fetchedCount",
  "jobCount",
  "errors",
  "warnings",
] as const;

const REQUIRED_JOB_FIELDS = [
  "externalId",
  "source",
  "sourceBoardId",
  "sourceBoardName",
  "title",
  "company",
  "url",
  "applicationUrl",
  "location",
  "workplaceType",
  "employmentType",
  "description",
  "postedAt",
  "updatedAt",
  "salaryMin",
  "salaryMax",
  "salaryCurrency",
  "department",
  "tags",
  "raw",
] as const;

const WORKPLACE_TYPES = new Set([
  "remote",
  "hybrid",
  "onsite",
  "unknown",
]);

const EMPLOYMENT_TYPES = new Set([
  "full-time",
  "part-time",
  "contract",
  "internship",
  "temporary",
  "unknown",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isTimestamp(value: unknown): value is string {
  return (
    isNonEmptyString(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function isAfterWithTolerance(
  later: string,
  earlier: string,
): boolean {
  return (
    Date.parse(later) >
    Date.parse(earlier) + TIMESTAMP_SKEW_TOLERANCE_MS
  );
}

function isMissingFile(error: unknown): boolean {
  return (
    isRecord(error) &&
    error.code === "ENOENT"
  );
}

function readArtifactErrors(value: unknown): ArtifactError[] {
  if (!Array.isArray(value)) return [];

  return value.filter(isRecord).map((error) => ({
    scope: typeof error.scope === "string" ? error.scope : undefined,
    type: typeof error.type === "string" ? error.type : undefined,
    message: typeof error.message === "string" ? error.message : undefined,
  }));
}

/**
 * Validate the artifact contract. The Python collector already applies the
 * same contract, but the file is an external trust boundary: a damaged or
 * hand-edited artifact must never silently become an empty job source.
 */
export function validateCollectionArtifact(
  payload: unknown,
): string[] {
  const errors: string[] = [];

  if (!isRecord(payload)) {
    return ["Collection artifact must be a JSON object."];
  }

  if (payload.schemaVersion !== ARTIFACT_SCHEMA_VERSION) {
    errors.push(
      `schemaVersion must be ${ARTIFACT_SCHEMA_VERSION}.`,
    );
  }

  if (payload.artifactType !== "collection") {
    errors.push("artifactType must be 'collection'.");
  }

  const collector = payload.collector;

  if (!isRecord(collector)) {
    errors.push("collector must be an object.");
  } else {
    if (!isNonEmptyString(collector.name)) {
      errors.push("collector.name is required.");
    }
    if (!isNonEmptyString(collector.version)) {
      errors.push("collector.version is required.");
    }
  }

  for (const field of ["generatedAt", "startedAt", "finishedAt"]) {
    if (!isTimestamp(payload[field])) {
      errors.push(`${field} must be an ISO-8601 timestamp.`);
    }
  }

  if (
    isTimestamp(payload.startedAt) &&
    isTimestamp(payload.finishedAt) &&
    isAfterWithTolerance(payload.startedAt, payload.finishedAt)
  ) {
    errors.push("startedAt must not be after finishedAt.");
  }

  if (
    isTimestamp(payload.finishedAt) &&
    isTimestamp(payload.generatedAt) &&
    isAfterWithTolerance(payload.finishedAt, payload.generatedAt)
  ) {
    errors.push("finishedAt must not be after generatedAt.");
  }

  const sourceResults = payload.sourceResults;

  if (!Array.isArray(sourceResults) || sourceResults.length === 0) {
    errors.push("sourceResults must be a non-empty list.");
  }

  const results = Array.isArray(sourceResults)
    ? sourceResults
    : [];

  const boards = new Map<string, ArtifactSourceResult>();

  for (const [index, value] of results.entries()) {
    const label = `sourceResults[${index}]`;

    if (!isRecord(value)) {
      errors.push(`${label} must be an object.`);
      continue;
    }

    for (const field of REQUIRED_SOURCE_RESULT_FIELDS) {
      if (!(field in value)) {
        errors.push(`${label}.${field} is required.`);
      }
    }

    const status = value.status;

    if (
      typeof status !== "string" ||
      !SOURCE_STATUSES.has(status as ArtifactSourceStatus)
    ) {
      errors.push(`${label}.status is invalid.`);
    }

    for (const field of [
      "source",
      "sourceBoardId",
      "sourceBoardName",
      "sourceType",
    ]) {
      if (!isNonEmptyString(value[field])) {
        errors.push(`${label}.${field} must be a non-empty string.`);
      }
    }

    if (!Number.isInteger(value.rank) || (value.rank as number) < 1) {
      errors.push(`${label}.rank must be a positive integer.`);
    }

    if (
      !Number.isInteger(value.durationMs) ||
      (value.durationMs as number) < 0
    ) {
      errors.push(`${label}.durationMs must be a non-negative integer.`);
    }

    if (
      !Number.isInteger(value.fetchedCount) ||
      (value.fetchedCount as number) < 0
    ) {
      errors.push(`${label}.fetchedCount must be a non-negative integer.`);
    }

    if (
      !Number.isInteger(value.jobCount) ||
      (value.jobCount as number) < 0
    ) {
      errors.push(`${label}.jobCount must be a non-negative integer.`);
    }

    if (typeof value.fullCoverage !== "boolean") {
      errors.push(`${label}.fullCoverage must be a boolean.`);
    }

    for (const field of ["startedAt", "finishedAt"]) {
      if (!isTimestamp(value[field])) {
        errors.push(`${label}.${field} must be an ISO-8601 timestamp.`);
      }
    }

    if (
      isTimestamp(value.startedAt) &&
      isTimestamp(value.finishedAt) &&
      isAfterWithTolerance(value.startedAt, value.finishedAt)
    ) {
      errors.push(`${label}.startedAt must not be after finishedAt.`);
    }

    if (
      isTimestamp(value.finishedAt) &&
      isTimestamp(payload.generatedAt) &&
      isAfterWithTolerance(value.finishedAt, payload.generatedAt)
    ) {
      errors.push(`${label}.finishedAt must not be after generatedAt.`);
    }

    if (!Array.isArray(value.errors)) {
      errors.push(`${label}.errors must be a list.`);
    }

    if (!Array.isArray(value.warnings)) {
      errors.push(`${label}.warnings must be a list.`);
    }

    const hasErrors =
      Array.isArray(value.errors) && value.errors.length > 0;
    const hasWarnings =
      Array.isArray(value.warnings) && value.warnings.length > 0;

    if (
      value.fullCoverage === true &&
      status !== "success" &&
      status !== "empty"
    ) {
      errors.push(
        `${label}.fullCoverage may only be true for a completed source.`,
      );
    }

    if (
      status === "success" &&
      Number.isInteger(value.jobCount) &&
      value.jobCount === 0
    ) {
      errors.push(`${label}.success requires at least one job.`);
    }

    if (
      (status === "empty" ||
        status === "failed" ||
        status === "skipped") &&
      Number.isInteger(value.jobCount) &&
      value.jobCount !== 0
    ) {
      errors.push(`${label}.${String(status)} must not contain jobs.`);
    }

    if (
      status === "partial" &&
      Number.isInteger(value.jobCount) &&
      value.jobCount === 0
    ) {
      errors.push(`${label}.partial requires at least one job.`);
    }

    if (status === "success" && (hasErrors || hasWarnings)) {
      errors.push(`${label}.success must not carry errors or warnings.`);
    }

    if (status === "partial" && !(hasErrors || hasWarnings)) {
      errors.push(`${label}.partial must record an error or warning.`);
    }

    if (status === "empty" && hasErrors) {
      errors.push(`${label}.empty must not carry errors.`);
    }

    if (status === "failed" && !(hasErrors || hasWarnings)) {
      errors.push(`${label}.failed must record an error or warning.`);
    }

    if (status === "skipped" && !hasErrors) {
      errors.push(`${label}.skipped must record its reason.`);
    }

    if (isNonEmptyString(value.sourceBoardId)) {
      if (boards.has(value.sourceBoardId)) {
        errors.push(
          `${label}.sourceBoardId is duplicated: ${value.sourceBoardId}.`,
        );
      } else {
        boards.set(value.sourceBoardId, value as unknown as ArtifactSourceResult);
      }
    }
  }

  const jobs = payload.jobs;

  if (!Array.isArray(jobs)) {
    errors.push("jobs must be a list.");
  }

  const jobRecords = Array.isArray(jobs) ? jobs : [];
  const jobCountsByBoard = new Map<string, number>();
  const seenJobKeys = new Set<string>();

  for (const [index, value] of jobRecords.entries()) {
    const label = `jobs[${index}]`;

    if (!isRecord(value)) {
      errors.push(`${label} must be an object.`);
      continue;
    }

    for (const field of REQUIRED_JOB_FIELDS) {
      if (!(field in value)) {
        errors.push(`${label}.${field} is required.`);
      }
    }

    for (const field of [
      "externalId",
      "source",
      "sourceBoardId",
      "sourceBoardName",
      "title",
      "company",
      "url",
      "applicationUrl",
    ]) {
      if (!isNonEmptyString(value[field])) {
        errors.push(`${label}.${field} must be a non-empty string.`);
      }
    }

    if (typeof value.description !== "string") {
      errors.push(`${label}.description must be a string.`);
    }

    if (
      typeof value.location !== "string"
    ) {
      errors.push(`${label}.location must be a string.`);
    }

    for (const field of ["postedAt", "updatedAt"]) {
      if (
        value[field] !== null &&
        !isTimestamp(value[field])
      ) {
        errors.push(`${label}.${field} must be an ISO-8601 timestamp or null.`);
      }
    }

    for (const field of ["salaryMin", "salaryMax"]) {
      if (value[field] !== null && !isFiniteNumber(value[field])) {
        errors.push(`${label}.${field} must be a number or null.`);
      }
    }

    for (const field of [
      "workplaceType",
      "employmentType",
      "salaryCurrency",
      "department",
    ]) {
      if (value[field] !== null && typeof value[field] !== "string") {
        errors.push(`${label}.${field} must be a string or null.`);
      }
    }

    if (!Array.isArray(value.tags)) {
      errors.push(`${label}.tags must be a list.`);
    }

    if (!isRecord(value.raw)) {
      errors.push(`${label}.raw must be an object.`);
    }

    if (isNonEmptyString(value.sourceBoardId)) {
      const board = boards.get(value.sourceBoardId);

      if (!board) {
        errors.push(
          `${label}.sourceBoardId has no matching source result: ` +
          `${value.sourceBoardId}.`,
        );
      } else {
        if (value.source !== board.source) {
          errors.push(
            `${label}.source does not match its source result.`,
          );
        }
        if (value.sourceBoardName !== board.sourceBoardName) {
          errors.push(
            `${label}.sourceBoardName does not match its source result.`,
          );
        }
      }

      jobCountsByBoard.set(
        value.sourceBoardId,
        (jobCountsByBoard.get(value.sourceBoardId) ?? 0) + 1,
      );
    }

    if (
      isNonEmptyString(value.sourceBoardId) &&
      isNonEmptyString(value.externalId)
    ) {
      const key = `${String(value.source)}:${value.sourceBoardId}:${value.externalId}`;

      if (seenJobKeys.has(key)) {
        errors.push(`${label} duplicates job identity ${key}.`);
      }
      seenJobKeys.add(key);
    }
  }

  for (const [index, value] of results.entries()) {
    if (!isRecord(value) || !isNonEmptyString(value.sourceBoardId)) {
      continue;
    }

    if (
      Number.isInteger(value.jobCount) &&
      value.jobCount !==
        (jobCountsByBoard.get(value.sourceBoardId) ?? 0)
    ) {
      errors.push(
        `sourceResults[${index}].jobCount is ${String(value.jobCount)} ` +
        `but ${jobCountsByBoard.get(value.sourceBoardId) ?? 0} jobs ` +
        `reference ${value.sourceBoardId}.`,
      );
    }
  }

  return errors;
}

/**
 * Parse one artifact payload, enforce schema and freshness, and return a
 * typed copy. A stale artifact is rejected as a whole so old data can never be
 * mistaken for this run's collection.
 */
export function parseCollectionArtifact(
  payload: unknown,
  options: {
    now?: Date;
    maxAgeMs?: number;
  } = {},
): CollectionArtifact {
  const errors = validateCollectionArtifact(payload);

  if (errors.length > 0) {
    throw new Error(
      "Collection artifact failed validation:\n" + errors.join("\n"),
    );
  }

  const artifact = payload as unknown as CollectionArtifact;
  const now = options.now ?? new Date();
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_ARTIFACT_MAX_AGE_MS;
  const generatedAt = Date.parse(artifact.generatedAt);
  const ageMs = now.getTime() - generatedAt;

  if (!Number.isFinite(generatedAt)) {
    throw new Error("Collection artifact has an invalid generatedAt timestamp.");
  }

  if (ageMs > maxAgeMs) {
    throw new Error(
      `Collection artifact is stale (generated ${Math.round(
        ageMs / 60_000,
      )} minutes ago; maximum allowed is ${Math.round(
        maxAgeMs / 60_000,
      )} minutes).`,
    );
  }

  // Reject any artifact that claims to be from the future. A future
  // `generatedAt` would flow into lifecycle `firstSeenAt` and violate the
  // `firstSeenAt <= verifiedAt` ordering guarantee downstream.
  if (ageMs < 0) {
    throw new Error(
      "Collection artifact has a generatedAt timestamp in the future.",
    );
  }

  for (const result of artifact.sourceResults) {
    const finishedAt = Date.parse(result.finishedAt);
    const sourceAgeMs = now.getTime() - finishedAt;

    if (sourceAgeMs > maxAgeMs) {
      throw new Error(
        `Collection artifact source ${result.sourceBoardName} ` +
        `(${result.sourceBoardId}) is stale (finished ` +
        `${Math.round(sourceAgeMs / 60_000)} minutes ago; maximum allowed ` +
        `is ${Math.round(maxAgeMs / 60_000)} minutes).`,
      );
    }
  }

  return artifact;
}

/**
 * Read and validate the artifact without throwing for the normal safe cases:
 * missing, stale, or malformed files. The caller decides whether an artifact is
 * required in the current environment.
 */
export async function loadCollectionArtifact(
  filePath: string,
  options: {
    now?: Date;
    maxAgeMs?: number;
  } = {},
): Promise<ArtifactLoadResult> {
  let raw: string;

  try {
    raw = await readFile(filePath, "utf-8");
  } catch (error: unknown) {
    if (isMissingFile(error)) {
      return {
        status: "missing",
        artifact: null,
        warnings: [
          `Collection artifact was not found at ${filePath}; ` +
          "continuing with connector-backed sources only.",
        ],
      };
    }

    return {
      status: "invalid",
      artifact: null,
      error:
        error instanceof Error
          ? error.message
          : "Unknown artifact read error.",
      warnings: [],
    };
  }

  let payload: unknown;

  try {
    payload = JSON.parse(raw);
  } catch {
    return {
      status: "invalid",
      artifact: null,
      error: `Collection artifact contains invalid JSON: ${filePath}.`,
      warnings: [],
    };
  }

  const errors = validateCollectionArtifact(payload);

  if (errors.length > 0) {
    return {
      status: "invalid",
      artifact: null,
      error:
        `Collection artifact failed validation: ${errors.join(" ")}`,
      warnings: [],
    };
  }

  try {
    const artifact = parseCollectionArtifact(payload, options);
    return {
      status: "loaded",
      artifact,
      warnings: [],
    };
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : String(error);

    return {
      status: message.includes("stale") ? "stale" : "invalid",
      artifact: null,
      error: message,
      warnings: [],
    };
  }
}

function normalizedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalString(value: unknown): string | undefined {
  const text = normalizedString(value);
  return text || undefined;
}

function mapWorkplaceType(value: unknown): Job["workplaceType"] {
  const normalized = normalizedString(value).toLowerCase();
  return WORKPLACE_TYPES.has(normalized)
    ? (normalized as Job["workplaceType"])
    : "unknown";
}

function mapEmploymentType(value: unknown): Job["employmentType"] {
  const normalized = normalizedString(value).toLowerCase();
  return EMPLOYMENT_TYPES.has(normalized)
    ? (normalized as Job["employmentType"])
    : "unknown";
}

function mapTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(
      value
        .filter((tag): tag is string => typeof tag === "string")
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  );
}

/**
 * Map one validated artifact job into the existing ingestion model.
 *
 * Provider identity is preserved exactly. `id` is the stable lifecycle key
 * (`source:sourceBoardId:externalId`), not a URL or title heuristic.
 */
export function mapArtifactJob(
  job: ArtifactJob,
  generatedAt: string,
): Job {
  const location = normalizedString(job.location);
  const workplaceType = mapWorkplaceType(job.workplaceType);
  const employmentType = mapEmploymentType(job.employmentType);
  const externalId = job.externalId.trim();
  const sourceBoardId = job.sourceBoardId.trim();

  return {
    id: `${job.source}:${sourceBoardId}:${externalId}`,
    externalId,
    sourceBoardId,
    company: job.company.trim(),
    title: job.title.trim(),
    description: job.description ?? "",
    location,
    locations: location ? [location] : [],
    workplaceType,
    employmentType,
    department: optionalString(job.department),
    salaryMin:
      typeof job.salaryMin === "number" ? job.salaryMin : undefined,
    salaryMax:
      typeof job.salaryMax === "number" ? job.salaryMax : undefined,
    salaryCurrency: optionalString(job.salaryCurrency),
    postedAt: job.postedAt ?? undefined,
    updatedAt: job.updatedAt ?? undefined,
    firstSeenAt: generatedAt,
    lastVerifiedAt: generatedAt,
    source: job.source as JobSource,
    sourceUrl: job.url.trim(),
    originalUrl: job.url.trim(),
    applicationUrl: job.applicationUrl.trim(),
    tags: mapTags(job.tags),
  };
}

/**
 * Turn validated artifact source results into SourceConfig entries that the
 * existing ingestion loop can process without special-casing fetch details.
 *
 * - Native connector boards win: an artifact board with the same ID is skipped
 *   so the same provider/company board is never collected twice.
 * - Skipped artifact sources are omitted. Failed sources remain so ingestion
 *   preserves their previous feed and fails the run.
 * - `coverage` is complete only when the Python collector read the whole board.
 */
export function buildArtifactSourceConfigs(
  artifact: CollectionArtifact,
  nativeBoardIds: ReadonlySet<string>,
): ArtifactSourceConfigResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const configs: SourceConfig[] = [];

  const recordUnmappable = (
    result: ArtifactSourceResult,
    message: string,
  ): void => {
    // Failed and partial results must never degrade to a warning: that would
    // let a broken collection look like a successful refresh. Skipped sources
    // are intentional and remain warnings.
    if (result.status === "failed" || result.status === "partial") {
      errors.push(message);
    } else {
      warnings.push(message);
    }
  };

  for (const result of artifact.sourceResults) {
    if (result.status === "skipped") {
      warnings.push(
        `${result.sourceBoardName} (${result.sourceBoardId}) was skipped ` +
        "by the Python collector.",
      );
      continue;
    }

    if (!isKnownJobSource(result.source)) {
      recordUnmappable(
        result,
        `${result.sourceBoardName} (${result.sourceBoardId}) uses unsupported ` +
        `source "${result.source}" and cannot be imported.`,
      );
      continue;
    }

    // The collector and the registry both enforce compliance, but the artifact
    // is an external trust boundary. A stale or hand-edited artifact must not
    // reintroduce a prohibited or unreviewed provider.
    const complianceError = getSourceEligibilityError(result.source);

    if (complianceError) {
      warnings.push(
        `${result.sourceBoardName} (${result.sourceBoardId}) was excluded ` +
        `from collection: ${complianceError}`,
      );
      continue;
    }

    if (nativeBoardIds.has(result.sourceBoardId)) {
      warnings.push(
        `${result.sourceBoardName} (${result.sourceBoardId}) is already ` +
        "handled by a native TypeScript connector; the artifact copy was skipped.",
      );
      continue;
    }

    const boardPrefix = `${result.source}:`;

    if (!result.sourceBoardId.startsWith(boardPrefix)) {
      recordUnmappable(
        result,
        `${result.sourceBoardId} has an unsupported board identity and ` +
        "cannot be imported.",
      );
      continue;
    }

    const boardToken = result.sourceBoardId.slice(boardPrefix.length);

    if (!boardToken || boardToken.includes(":")) {
      recordUnmappable(
        result,
        `${result.sourceBoardId} has an unsupported board identity and ` +
        "cannot be imported.",
      );
      continue;
    }

    const boardJobs = artifact.jobs
      .filter((job) => job.sourceBoardId === result.sourceBoardId)
      .map((job) => ({
        ...mapArtifactJob(job, artifact.generatedAt),
        // The UI labels this value as "Source checked". For artifact jobs the
        // provider was read when the Python source finished, not when
        // TypeScript later reconciled the artifact.
        lastVerifiedAt: result.finishedAt,
      }));

    const complete =
      result.fullCoverage === true &&
      (result.status === "success" || result.status === "empty");

    configs.push({
      id: result.sourceBoardId,
      name: result.sourceBoardName,
      source: result.source as JobSource,
      boardToken,
      outputFile: `${result.source}-${boardToken}.json`,
      fetchJobs: async () => boardJobs,
      origin: "python-artifact",
      coverage: complete ? "complete" : "sampled",
      boardKind:
        result.sourceType === "company-board" ? "direct" : "feed",
      artifactStatus: result.status,
      artifactErrors: result.errors,
      artifactWarnings: result.warnings,
    });
  }

  return { configs, warnings, errors };
}
