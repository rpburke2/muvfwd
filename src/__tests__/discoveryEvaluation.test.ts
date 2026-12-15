import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { Job } from "../types/job.js";

import {
  assertSafeReportPath,
  buildFeedIndex,
  buildShadowEvaluation,
  countFeedOverlap,
  directFeedJobIds,
  evaluateBoard,
  jobKey,
  normalize,
  urlKey,
  type ShadowBoardInput,
} from "../pipeline/shadowEvaluation.js";

function makeJob(overrides: Partial<Job> = {}): Job {
  const id = overrides.id ?? "greenhouse-acme-1";
  return {
    id,
    externalId: "1",
    sourceBoardId: "greenhouse:acme",
    company: "Acme",
    title: "Software Engineer",
    description: "Build backend services.",
    location: "Remote",
    locations: ["Remote"],
    workplaceType: "remote",
    employmentType: "full-time",
    firstSeenAt: "2026-12-01T00:00:00Z",
    lastVerifiedAt: "2026-12-01T00:00:00Z",
    source: "greenhouse",
    sourceUrl: "https://boards.greenhouse.io/acme/jobs/1",
    originalUrl: "https://boards.greenhouse.io/acme/jobs/1",
    applicationUrl: "https://boards.greenhouse.io/acme/jobs/1",
    ...overrides,
  } as Job;
}

function board(
  overrides: Partial<ShadowBoardInput> = {},
): ShadowBoardInput {
  return {
    sourceBoardId: "workable:acme",
    source: "workable",
    name: "Acme",
    status: "success",
    fullCoverage: true,
    errors: [],
    warnings: [],
    jobs: [],
    ...overrides,
  };
}

describe("shadow evaluation helpers", () => {
  it("refuses to write the report over an input or into published directories", () => {
    assert.throws(
      () => assertSafeReportPath("public/jobs.json", ["public", "state"]),
      /inside public\//,
    );
    assert.throws(
      () => assertSafeReportPath("state/evaluation.json", ["public", "state"]),
      /inside state\//,
    );
    assert.throws(
      () =>
        assertSafeReportPath(
          "output/shadow-artifact.json",
          ["output/shadow-artifact.json"],
        ),
      /Refusing to overwrite/,
    );

    const allowed = assertSafeReportPath(
      "output/shadow-evaluation.json",
      ["public", "state", "output/shadow-artifact.json"],
    );
    assert.equal(allowed.endsWith("shadow-evaluation.json"), true);
  });

  it("normalizes company/title keys and strips query strings from URLs", () => {
    assert.equal(jobKey("Acme, Inc.", "Senior Engineer"), "acme inc|senior engineer");
    assert.equal(
      urlKey("https://boards.greenhouse.io/acme/jobs/1?utm_source=x#app"),
      "https://boards.greenhouse.io/acme/jobs/1",
    );
    assert.equal(normalize("  Data & AI  "), "data ai");
  });

  it("separates direct boards from aggregator boards in the feed index", () => {
    const index = buildFeedIndex([
      makeJob({ id: "direct-1", sourceBoardId: "greenhouse:acme" }),
      makeJob({
        id: "agg-1",
        sourceBoardId: "remotive:all",
        source: "remotive",
        company: "Beta",
        title: "Data Engineer",
      }),
    ]);

    assert.equal(index.total, 2);
    assert.equal(index.direct.has(jobKey("Acme", "Software Engineer")), true);
    assert.equal(index.aggregator.has(jobKey("Beta", "Data Engineer")), true);
    assert.equal(index.direct.has(jobKey("Beta", "Data Engineer")), false);
  });

  it("reports aggregator overlap separately from direct-board duplicates", () => {
    const feedJobs = [
      makeJob({
        id: "agg-1", sourceBoardId: "remotive:all", source: "remotive",
        applicationUrl: "https://remotive.com/remote-jobs/agg-1",
      }),
      makeJob({
        id: "direct-1", sourceBoardId: "greenhouse:beta", company: "Beta",
        applicationUrl: "https://boards.greenhouse.io/beta/jobs/1",
      }),
    ];
    const index = buildFeedIndex(feedJobs);
    const directIds = directFeedJobIds(feedJobs);

    const aggregatorCopy = makeJob({
      id: "shadow-1",
      sourceBoardId: "workable:acme",
      source: "workable",
      applicationUrl: "https://apply.workable.com/acme/j/1",
    });
    const directCopy = makeJob({
      id: "shadow-2",
      sourceBoardId: "workable:beta",
      source: "workable",
      company: "Beta",
      applicationUrl: "https://apply.workable.com/beta/j/1",
    });

    assert.deepEqual(countFeedOverlap(aggregatorCopy, index, directIds), {
      direct: 0,
      aggregator: 1,
    });
    assert.deepEqual(countFeedOverlap(directCopy, index, directIds), {
      direct: 1,
      aggregator: 0,
    });
  });
});

describe("evaluateBoard", () => {
  it("marks a clean technical board ready for review", () => {
    const jobs = [
      makeJob({ id: "1", sourceBoardId: "workable:acme", source: "workable" }),
      makeJob({
        id: "2",
        sourceBoardId: "workable:acme",
        source: "workable",
        title: "Backend Engineer",
        externalId: "2",
        applicationUrl: "https://apply.workable.com/acme/j/2",
      }),
      makeJob({
        id: "3",
        sourceBoardId: "workable:acme",
        source: "workable",
        title: "Data Scientist",
        externalId: "3",
        applicationUrl: "https://apply.workable.com/acme/j/3",
      }),
    ];

    const evaluation = evaluateBoard(
      board({ jobs }),
      buildFeedIndex([]),
      new Set(),
    );

    assert.equal(evaluation.jobs, 3);
    assert.equal(evaluation.verdict, "ready-for-review");
    assert.equal(evaluation.coverage, "complete");
    assert.ok(evaluation.relevant >= 2);
    assert.equal(
      evaluation.relevant + evaluation.review + evaluation.excluded,
      3,
    );
  });

  it("flags a board whose jobs mostly duplicate direct listings", () => {
    const feedJobs = [
      makeJob({ id: "feed-1", sourceBoardId: "greenhouse:acme" }),
      makeJob({ id: "feed-2", sourceBoardId: "greenhouse:acme", title: "Backend Engineer" }),
    ];
    const jobs = [
      makeJob({ id: "1", sourceBoardId: "workable:acme", source: "workable" }),
      makeJob({
        id: "2", sourceBoardId: "workable:acme", source: "workable",
        title: "Backend Engineer", externalId: "2",
        applicationUrl: "https://apply.workable.com/acme/j/2",
      }),
    ];

    const evaluation = evaluateBoard(
      board({ jobs }),
      buildFeedIndex(feedJobs),
      directFeedJobIds(feedJobs),
    );

    assert.equal(evaluation.duplicatesOfDirect, 2);
    assert.equal(evaluation.verdict, "needs-review");
    assert.ok(
      evaluation.verdictReasons.some((reason) => reason.includes("duplicate")),
    );
  });

  it("blocks failed boards and boards with no jobs", () => {
    const failed = evaluateBoard(
      board({ status: "failed", errors: [{ message: "timeout" }] }),
      buildFeedIndex([]),
      new Set(),
    );
    assert.equal(failed.verdict, "blocked");

    const empty = evaluateBoard(board({ jobs: [] }), buildFeedIndex([]), new Set());
    assert.equal(empty.verdict, "blocked");
  });

  it("marks sampled boards as sampled, never complete", () => {
    const evaluation = evaluateBoard(
      board({ fullCoverage: false, jobs: [makeJob({ sourceBoardId: "workable:acme", source: "workable" })] }),
      buildFeedIndex([]),
      new Set(),
    );
    assert.equal(evaluation.coverage, "sampled");
  });
});

describe("buildShadowEvaluation", () => {
  it("aggregates totals and keeps every board in the report", () => {
    const evaluation = buildShadowEvaluation({
      boards: [
        board({
          jobs: [
            makeJob({ id: "1", sourceBoardId: "workable:acme", source: "workable" }),
          ],
        }),
        board({
          sourceBoardId: "recruitee:beta",
          source: "recruitee",
          name: "Beta",
          jobs: [
            makeJob({
              id: "2", sourceBoardId: "recruitee:beta", source: "recruitee",
              company: "Beta", title: "Platform Engineer",
            }),
          ],
        }),
      ],
      feedJobs: [],
      shadowArtifact: "output/shadow-artifact.json",
      feedArtifact: "public/jobs.json",
      now: new Date("2026-12-14T00:00:00Z"),
    });

    assert.equal(evaluation.totals.boards, 2);
    assert.equal(evaluation.totals.jobs, 2);
    assert.equal(evaluation.schemaVersion, 1);
    assert.equal(evaluation.artifactType, "shadow-evaluation");
    assert.equal(evaluation.generatedAt, "2026-12-14T00:00:00.000Z");
    assert.equal(evaluation.boards.length, 2);
  });
});
