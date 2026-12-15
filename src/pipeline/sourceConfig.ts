
import type { Job } from "../types/job.js";

import { fetchAshbyJobs } from "../connectors/ashby.js";
import { fetchGreenhouseJobs } from "../connectors/greenhouse.js";
import { fetchLeverJobs } from "../connectors/lever.js";
import { getSourceEligibilityError } from "./sourceCompliance.js";

export type ConnectedSource = "greenhouse" | "lever" | "ashby";

export type SourceOrigin = "native" | "python-artifact";
export type SourceCoverage = "complete" | "sampled";
export type SourceKind = "direct" | "feed";

export interface SourceConfig {
  id: string;
  name: string;
  source: Job["source"];
  boardToken: string;
  outputFile: string;
  fetchJobs: () => Promise<Job[]>;

  // Connector boards are trusted to report the full board. Python artifact
  // boards carry the collector's coverage decision. `sampled` boards contribute
  // observed jobs but must never close listings by absence.
  origin?: SourceOrigin;
  coverage?: SourceCoverage;
  // How the source is reported by source health: employer ATS boards are
  // `direct`; multi-company job boards and aggregators are `feed`.
  boardKind?: SourceKind;
  artifactStatus?: "success" | "empty" | "partial" | "failed" | "skipped";
  artifactErrors?: Array<{
    scope?: string;
    type?: string;
    message?: string;
  }>;
  artifactWarnings?: string[];
}

interface SourceDefinition {
  name: string;
  source: ConnectedSource;
  boardToken: string;
}

function createFetcher(
  source: ConnectedSource,
  boardToken: string,
  name: string,
): () => Promise<Job[]> {
  switch (source) {
    case "greenhouse":
      return () => fetchGreenhouseJobs(boardToken);
    case "lever":
      return () => fetchLeverJobs(boardToken, name);
    case "ashby":
      return () => fetchAshbyJobs(boardToken, name);
  }

  throw new Error(`Unsupported connector source: ${String(source)}.`);
}

/**
 * Build a source entry from one board definition so the board identity,
 * output file, and fetcher cannot drift apart.
 */
export function createSourceConfig(
  definition: SourceDefinition,
): SourceConfig {
  const { name, source, boardToken } = definition;

  return {
    id: `${source}:${boardToken}`,
    name,
    source,
    boardToken,
    outputFile: `${source}-${boardToken}.json`,
    fetchJobs: createFetcher(source, boardToken, name),
    boardKind: "direct",
  };
}

/**
 * Employer boards collected by the ingestion pipeline.
 *
 * Every entry must have a connector-backed source. Board tokens are
 * verified against the public ATS endpoint before being added here.
 */
export const SOURCES: readonly SourceConfig[] = Object.freeze([
  createSourceConfig({
    name: "GitLab",
    source: "greenhouse",
    boardToken: "gitlab",
  }),
  createSourceConfig({
    name: "Oscar Health",
    source: "greenhouse",
    boardToken: "oscar",
  }),
  createSourceConfig({
    name: "Affirm",
    source: "greenhouse",
    boardToken: "affirm",
  }),
  createSourceConfig({
    name: "Reddit",
    source: "greenhouse",
    boardToken: "reddit",
  }),
  createSourceConfig({
    name: "Robinhood",
    source: "greenhouse",
    boardToken: "robinhood",
  }),
  createSourceConfig({
    name: "Palantir",
    source: "lever",
    boardToken: "palantir",
  }),
  createSourceConfig({
    name: "Ramp",
    source: "ashby",
    boardToken: "ramp",
  }),
  createSourceConfig({
    name: "Notion",
    source: "ashby",
    boardToken: "notion",
  }),
  createSourceConfig({
    name: "Sierra",
    source: "ashby",
    boardToken: "sierra",
  }),
  createSourceConfig({
    name: "Supabase",
    source: "ashby",
    boardToken: "supabase",
  }),
]);

const CONNECTED_SOURCES = new Set<Job["source"]>([
  "greenhouse",
  "lever",
  "ashby",
]);

// Sources that may arrive through the validated Python artifact. Keeping this
// list separate means a native SourceConfig cannot silently claim a connector
// that does not exist.
const ARTIFACT_SOURCES = new Set<Job["source"]>([
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "personio",
  "teamtailor",
  "recruitee",
  "smartrecruiters",
  "remotive",
  "remoteok",
  "weworkremotely",
  "jobicy",
  "himalayas",
  "adzuna",
  "usajobs",
]);

// Lowercase-only tokens prevent collisions on case-insensitive filesystems.
const BOARD_TOKEN_PATTERN = /^[a-z0-9_-]+$/;
const OUTPUT_FILE_PATTERN = /^[a-z0-9_-]+\.json$/;
const ORIGINS = new Set<SourceOrigin>(["native", "python-artifact"]);
const COVERAGES = new Set<SourceCoverage>(["complete", "sampled"]);
const SOURCE_KINDS = new Set<SourceKind>(["direct", "feed"]);
const ARTIFACT_STATUSES = new Set([
  "success",
  "empty",
  "partial",
  "failed",
  "skipped",
]);

export function isKnownJobSource(
  value: unknown,
): value is Job["source"] {
  return (
    typeof value === "string" &&
    ARTIFACT_SOURCES.has(value as Job["source"])
  );
}

/**
 * Validate static source configuration before any network work starts.
 * This catches misconfigured boards without changing runtime ingestion.
 */
export function validateSourceRegistry(
  sources: readonly SourceConfig[],
): string[] {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  const seenOutputFiles = new Set<string>();

  for (const [index, config] of sources.entries()) {
    const label = config.id?.trim() || `source at index ${index}`;

    if (!config.id?.trim()) {
      errors.push(`${label}: board ID is required.`);
    }

    if (!config.name?.trim()) {
      errors.push(`${label}: company name is required.`);
    }

    if (config.origin === "python-artifact") {
      if (!ARTIFACT_SOURCES.has(config.source)) {
        errors.push(
          `${label}: source "${String(config.source)}" is not supported by the artifact adapter.`,
        );
      }
    } else if (!CONNECTED_SOURCES.has(config.source)) {
      errors.push(
        `${label}: source "${String(config.source)}" has no connector.`,
      );
    }

    // Compliance is checked for every board, native or artifact. A working
    // connector is not permission: prohibited, unresolved, and unreviewed
    // sources are rejected here before any network or file work starts.
    const complianceError = getSourceEligibilityError(
      String(config.source),
    );

    if (complianceError) {
      errors.push(`${label}: ${complianceError}`);
    }

    if (config.origin !== undefined && !ORIGINS.has(config.origin)) {
      errors.push(
        `${label}: origin "${String(config.origin)}" is invalid.`,
      );
    }

    if (config.coverage !== undefined && !COVERAGES.has(config.coverage)) {
      errors.push(
        `${label}: coverage "${String(config.coverage)}" is invalid.`,
      );
    }

    if (
      config.boardKind !== undefined &&
      !SOURCE_KINDS.has(config.boardKind)
    ) {
      errors.push(
        `${label}: boardKind "${String(config.boardKind)}" is invalid.`,
      );
    }

    if (
      config.artifactStatus !== undefined &&
      !ARTIFACT_STATUSES.has(config.artifactStatus)
    ) {
      errors.push(
        `${label}: artifactStatus "${String(config.artifactStatus)}" is invalid.`,
      );
    }

    if (
      config.origin !== "python-artifact" &&
      (config.artifactStatus !== undefined ||
        config.artifactErrors !== undefined ||
        config.artifactWarnings !== undefined)
    ) {
      errors.push(
        `${label}: artifact fields are only valid for python-artifact sources.`,
      );
    }

    if (!BOARD_TOKEN_PATTERN.test(config.boardToken ?? "")) {
      errors.push(`${label}: board token is invalid.`);
    }

    if (config.id !== `${config.source}:${config.boardToken}`) {
      errors.push(
        `${label}: board ID must match "<source>:<boardToken>".`,
      );
    }

    if (!OUTPUT_FILE_PATTERN.test(config.outputFile ?? "")) {
      errors.push(`${label}: output file name is invalid.`);
    }

    if (
      config.outputFile !==
      `${config.source}-${config.boardToken}.json`
    ) {
      errors.push(
        `${label}: output file must match "<source>-<boardToken>.json".`,
      );
    }

    if (typeof config.fetchJobs !== "function") {
      errors.push(`${label}: fetchJobs must be a function.`);
    }

    if (config.id?.trim()) {
      const idKey = config.id.toLowerCase();

      if (seenIds.has(idKey)) {
        errors.push(`${label}: duplicate board ID (case-insensitive).`);
      } else {
        seenIds.add(idKey);
      }
    }

    if (config.outputFile?.trim()) {
      const outputKey = config.outputFile.toLowerCase();

      if (seenOutputFiles.has(outputKey)) {
        errors.push(`${label}: duplicate output file (case-insensitive).`);
      } else {
        seenOutputFiles.add(outputKey);
      }
    }
  }

  return errors;
}
