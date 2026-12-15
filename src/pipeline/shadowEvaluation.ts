/**
 * Pure helpers for evaluating a shadow collection artifact.
 *
 * No file or network access lives here: the CLI wrapper reads the artifacts and
 * this module produces the per-board report. Keeping it pure makes the
 * relevance, duplicate, and verdict rules testable without touching production
 * state.
 */
import type { Job } from "../types/job.js";

import { checkJobQuality } from "../utils/jobQuality.js";
import { classifyJobs } from "../utils/jobRelevance.js";

// Advisory thresholds for the Founder review, not automatic approval rules.
export const MIN_RELEVANT_RATIO = 0.5;
export const MAX_UNEXPLAINED_DUPLICATE_RATIO = 0.1;

export type ShadowVerdict = "ready-for-review" | "needs-review" | "blocked";

export interface ShadowBoardInput {
  sourceBoardId: string;
  source: string;
  name: string;
  status: string;
  fullCoverage: boolean;
  errors: unknown[];
  warnings: string[];
  jobs: Job[];
}

export interface FeedIndex {
  total: number;
  direct: Set<string>;
  aggregator: Set<string>;
  byApplicationUrl: Map<string, string[]>;
}

export interface BoardEvaluation {
  sourceBoardId: string;
  source: string;
  name: string;
  status: string;
  coverage: "complete" | "sampled";
  jobs: number;
  relevant: number;
  review: number;
  excluded: number;
  careerAreas: Record<string, number>;
  duplicatesOfDirect: number;
  duplicatesOfAggregator: number;
  qualityRejected: number;
  qualityDuplicates: number;
  qualityWarnings: number;
  errors: unknown[];
  warnings: string[];
  sampleTitles: string[];
  verdict: ShadowVerdict;
  verdictReasons: string[];
}

export interface ShadowEvaluation {
  schemaVersion: 1;
  artifactType: "shadow-evaluation";
  generatedAt: string;
  shadowArtifact: string;
  feedArtifact: string;
  feedJobs: number;
  thresholds: {
    minRelevantRatio: number;
    maxUnexplainedDuplicateRatio: number;
  };
  totals: {
    boards: number;
    jobs: number;
    relevant: number;
    review: number;
    excluded: number;
    duplicatesOfDirect: number;
    duplicatesOfAggregator: number;
    blocked: number;
    needsReview: number;
    ready: number;
  };
  boards: BoardEvaluation[];
}

import { basename, resolve, sep } from "node:path";

export function assertSafeReportPath(
  target: string,
  forbidden: readonly string[],
): string {
  const resolved = resolve(target);

  for (const entry of forbidden) {
    const blocked = resolve(entry);
    if (resolved === blocked) {
      throw new Error(
        `Refusing to overwrite ${basename(blocked)} with the shadow evaluation.`,
      );
    }
    if (resolved.startsWith(blocked + sep)) {
      throw new Error(
        `Refusing to write the shadow evaluation inside ${basename(blocked)}/.`,
      );
    }
  }

  return resolved;
}

export function normalize(value: string | undefined | null): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function jobKey(company: string, title: string): string {
  return `${normalize(company)}|${normalize(title)}`;
}

export function urlKey(value: string | undefined | null): string {
  if (!value) {
    return "";
  }
  try {
    const url = new URL(value);
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return "";
  }
}

export function isAggregatorBoard(boardId: string): boolean {
  return boardId.endsWith(":all");
}

export function buildFeedIndex(jobs: readonly Job[]): FeedIndex {
  const direct = new Set<string>();
  const aggregator = new Set<string>();
  const byApplicationUrl = new Map<string, string[]>();

  for (const job of jobs) {
    const key = jobKey(job.company, job.title);
    if (isAggregatorBoard(job.sourceBoardId ?? "")) {
      aggregator.add(key);
    } else {
      direct.add(key);
    }

    const normalizedUrl = urlKey(job.applicationUrl);
    if (normalizedUrl) {
      const existing = byApplicationUrl.get(normalizedUrl) ?? [];
      existing.push(job.id);
      byApplicationUrl.set(normalizedUrl, existing);
    }
  }

  return { total: jobs.length, direct, aggregator, byApplicationUrl };
}

/**
 * Count whether a shadow job already appears in the published feed.
 *
 * A URL match is only treated as a direct-board duplicate when the matching
 * feed job itself belongs to a direct board. Aggregator copies are reported
 * separately so overlap with the aggregator feeds stays visible.
 */
export function countFeedOverlap(
  job: Job,
  index: FeedIndex,
  directIds: ReadonlySet<string>,
): { direct: number; aggregator: number } {
  const key = jobKey(job.company, job.title);
  const byUrl = index.byApplicationUrl.get(urlKey(job.applicationUrl)) ?? [];

  return {
    direct: (index.direct.has(key) || byUrl.some((id) => directIds.has(id)))
      ? 1
      : 0,
    aggregator: index.aggregator.has(key) ? 1 : 0,
  };
}

/** Ids of feed jobs that belong to an employer board rather than an aggregator. */
export function directFeedJobIds(feedJobs: readonly Job[]): Set<string> {
  return new Set(
    feedJobs
      .filter((job) => !isAggregatorBoard(job.sourceBoardId ?? ""))
      .map((job) => job.id),
  );
}

export function evaluateBoard(
  board: ShadowBoardInput,
  feed: FeedIndex,
  directIds: ReadonlySet<string>,
): BoardEvaluation {
  const report = checkJobQuality(board.jobs);
  const classified = classifyJobs(report.accepted);

  const careerAreas: Record<string, number> = {};
  let relevant = 0;
  let review = 0;
  let excluded = 0;
  let duplicatesOfDirect = 0;
  let duplicatesOfAggregator = 0;

  for (const job of classified) {
    if (job.relevanceStatus === "relevant") {
      relevant += 1;
    } else if (job.relevanceStatus === "review") {
      review += 1;
    } else {
      excluded += 1;
    }

    if (job.careerArea) {
      careerAreas[job.careerArea] =
        (careerAreas[job.careerArea] ?? 0) + 1;
    }

    const overlap = countFeedOverlap(job, feed, directIds);
    duplicatesOfDirect += overlap.direct;
    duplicatesOfAggregator += overlap.aggregator;
  }

  const total = classified.length;
  const relevantRatio = total > 0 ? relevant / total : 0;
  const duplicateRatio = total > 0 ? duplicatesOfDirect / total : 0;
  const verdictReasons: string[] = [];

  if (board.status === "failed") {
    verdictReasons.push("The shadow collection failed for this board.");
  }
  if (total === 0) {
    verdictReasons.push("The board returned no jobs in shadow collection.");
  }
  if (report.rejected.length > 0) {
    verdictReasons.push(
      `${report.rejected.length} job(s) failed schema validation.`,
    );
  }
  if (total > 0 && relevantRatio < MIN_RELEVANT_RATIO) {
    verdictReasons.push(
      `Only ${Math.round(relevantRatio * 100)}% of jobs are relevant ` +
      `(threshold ${Math.round(MIN_RELEVANT_RATIO * 100)}%).`,
    );
  }
  if (duplicateRatio > MAX_UNEXPLAINED_DUPLICATE_RATIO) {
    verdictReasons.push(
      `${duplicatesOfDirect} of ${total} jobs duplicate direct-board ` +
      "listings in the published feed.",
    );
  }
  if (board.warnings.length > 0) {
    verdictReasons.push(
      `${board.warnings.length} source warning(s) recorded.`,
    );
  }

  let verdict: ShadowVerdict = "ready-for-review";
  if (
    board.status === "failed" ||
    total === 0 ||
    report.rejected.length > 0
  ) {
    verdict = "blocked";
  } else if (verdictReasons.length > 0) {
    verdict = "needs-review";
  }

  return {
    sourceBoardId: board.sourceBoardId,
    source: board.source,
    name: board.name,
    status: board.status,
    coverage: board.fullCoverage ? "complete" : "sampled",
    jobs: total,
    relevant,
    review,
    excluded,
    careerAreas,
    duplicatesOfDirect,
    duplicatesOfAggregator,
    qualityRejected: report.rejected.length,
    qualityDuplicates: report.duplicates.length,
    qualityWarnings: report.warnings.length,
    errors: board.errors,
    warnings: board.warnings,
    sampleTitles: report.accepted.slice(0, 5).map((job) => job.title),
    verdict,
    verdictReasons,
  };
}

export function buildShadowEvaluation(input: {
  boards: ShadowBoardInput[];
  feedJobs: Job[];
  shadowArtifact: string;
  feedArtifact: string;
  now?: Date;
}): ShadowEvaluation {
  const feed = buildFeedIndex(input.feedJobs);
  const directIds = directFeedJobIds(input.feedJobs);

  const boards = input.boards.map((board) =>
    evaluateBoard(board, feed, directIds)
  );

  const totals = boards.reduce(
    (accumulator, board) => ({
      boards: accumulator.boards + 1,
      jobs: accumulator.jobs + board.jobs,
      relevant: accumulator.relevant + board.relevant,
      review: accumulator.review + board.review,
      excluded: accumulator.excluded + board.excluded,
      duplicatesOfDirect:
        accumulator.duplicatesOfDirect + board.duplicatesOfDirect,
      duplicatesOfAggregator:
        accumulator.duplicatesOfAggregator + board.duplicatesOfAggregator,
      blocked: accumulator.blocked + (board.verdict === "blocked" ? 1 : 0),
      needsReview:
        accumulator.needsReview + (board.verdict === "needs-review" ? 1 : 0),
      ready: accumulator.ready + (board.verdict === "ready-for-review" ? 1 : 0),
    }),
    {
      boards: 0,
      jobs: 0,
      relevant: 0,
      review: 0,
      excluded: 0,
      duplicatesOfDirect: 0,
      duplicatesOfAggregator: 0,
      blocked: 0,
      needsReview: 0,
      ready: 0,
    },
  );

  return {
    schemaVersion: 1,
    artifactType: "shadow-evaluation",
    generatedAt: (input.now ?? new Date()).toISOString(),
    shadowArtifact: input.shadowArtifact,
    feedArtifact: input.feedArtifact,
    feedJobs: feed.total,
    thresholds: {
      minRelevantRatio: MIN_RELEVANT_RATIO,
      maxUnexplainedDuplicateRatio: MAX_UNEXPLAINED_DUPLICATE_RATIO,
    },
    totals,
    boards,
  };
}
