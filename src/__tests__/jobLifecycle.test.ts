import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { Job } from "../types/job.js";
import type { JobLifecycleState } from "../types/jobLifecycle.js";
import {
  LIFECYCLE_POLICY,
  createInitialJobLifecycleState,
  createJobKey,
  reconcileJobLifecycle,
  type SuccessfulBoard,
} from "../utils/jobLifecycle.js";

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "greenhouse-acme-100",
    externalId: "100",
    sourceBoardId: "greenhouse:acme",
    company: "Acme Corp",
    title: "Software Engineer",
    description: "Build web services.",
    location: "Remote",
    locations: ["Remote"],
    workplaceType: "remote",
    employmentType: "full-time",
    firstSeenAt: "2026-12-01T00:00:00Z",
    lastVerifiedAt: "2026-12-01T00:00:00Z",
    source: "greenhouse",
    sourceUrl: "https://boards.greenhouse.io/acme/jobs/100",
    originalUrl: "https://boards.greenhouse.io/acme/jobs/100",
    applicationUrl: "https://boards.greenhouse.io/acme/jobs/100#app",
    ...overrides,
  };
}

describe("createJobKey", () => {
  it("formats a stable source:sourceBoardId:externalId key", () => {
    const job = makeJob({
      source: "lever",
      sourceBoardId: "lever:beta",
      externalId: "abc-123",
    });

    assert.equal(createJobKey(job), "lever:lever:beta:abc-123");
  });

  it("throws when sourceBoardId or externalId is missing, empty, or whitespace", () => {
    assert.throws(
      () => createJobKey(makeJob({ sourceBoardId: undefined })),
      /Cannot create lifecycle key/,
    );
    assert.throws(
      () => createJobKey(makeJob({ sourceBoardId: "   " })),
      /Cannot create lifecycle key/,
    );
    assert.throws(
      () => createJobKey(makeJob({ externalId: "" })),
      /Cannot create lifecycle key/,
    );
    assert.throws(
      () => createJobKey(makeJob({ externalId: "  \t " })),
      /Cannot create lifecycle key/,
    );
  });
});

describe("createInitialJobLifecycleState", () => {
  it("initializes version 1 active records with consecutiveMisses 0", () => {
    const job = makeJob({
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T06:00:00Z",
    });

    const state = createInitialJobLifecycleState([job], "2026-12-01T06:00:00Z");

    assert.equal(state.version, 1);
    assert.equal(state.updatedAt, "2026-12-01T06:00:00Z");
    assert.equal(state.records.length, 1);
    assert.deepEqual(state.records[0], {
      jobKey: "greenhouse:greenhouse:acme:100",
      source: "greenhouse",
      sourceBoardId: "greenhouse:acme",
      externalId: "100",
      status: "active",
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastSeenAt: "2026-12-01T06:00:00Z",
      consecutiveMisses: 0,
      lastKnownJob: job,
    });
  });

  it("throws on invalid updatedAt or duplicate jobKey", () => {
    const job = makeJob();

    assert.throws(
      () => createInitialJobLifecycleState([job], "not-a-timestamp"),
      /Invalid lifecycle timestamp: updatedAt/,
    );

    assert.throws(
      () =>
        createInitialJobLifecycleState(
          [job, makeJob({ id: "different-internal-id" })],
          "2026-12-01T06:00:00Z",
        ),
      /Duplicate job while initializing lifecycle state/,
    );
  });
});

describe("reconcileJobLifecycle", () => {
  it("enforces the expected lifecycle policy constants", () => {
    assert.equal(LIFECYCLE_POLICY.missesBeforeRetirement, 3);
    assert.equal(LIFECYCLE_POLICY.retirementGracePeriodDays, 14);
  });

  it("discovers new jobs as active with consecutiveMisses 0", () => {
    const initial = createInitialJobLifecycleState([], "2026-12-01T00:00:00Z");
    const newJob = makeJob({
      firstSeenAt: "2026-12-02T00:00:00Z",
      lastVerifiedAt: "2026-12-02T00:00:00Z",
    });
    const boards: SuccessfulBoard[] = [
      { id: "greenhouse:acme", source: "greenhouse" },
    ];

    const next = reconcileJobLifecycle(
      initial,
      [newJob],
      boards,
      "2026-12-02T00:00:00Z",
    );

    assert.equal(next.updatedAt, "2026-12-02T00:00:00Z");
    assert.equal(next.records.length, 1);
    assert.equal(next.records[0].status, "active");
    assert.equal(next.records[0].consecutiveMisses, 0);
    assert.equal(next.records[0].firstSeenAt, "2026-12-02T00:00:00Z");
    assert.equal(next.records[0].lastSeenAt, "2026-12-02T00:00:00Z");
    assert.equal(next.records[0].lastKnownJob, newJob);
  });

  it("preserves original firstSeenAt and updates lastSeenAt and lastKnownJob on re-observation", () => {
    const originalJob = makeJob({
      title: "Software Engineer",
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T00:00:00Z",
    });
    const initial = createInitialJobLifecycleState(
      [originalJob],
      "2026-12-01T00:00:00Z",
    );

    const updatedIncomingJob = makeJob({
      title: "Senior Software Engineer",
      firstSeenAt: "2026-12-05T00:00:00Z",
      lastVerifiedAt: "2026-12-05T00:00:00Z",
    });

    const next = reconcileJobLifecycle(
      initial,
      [updatedIncomingJob],
      [{ id: "greenhouse:acme", source: "greenhouse" }],
      "2026-12-05T00:00:00Z",
    );

    assert.equal(next.records.length, 1);
    const record = next.records[0];
    assert.equal(record.status, "active");
    assert.equal(record.firstSeenAt, "2026-12-01T00:00:00Z");
    assert.equal(record.lastSeenAt, "2026-12-05T00:00:00Z");
    assert.equal(record.consecutiveMisses, 0);
    assert.equal(record.lastKnownJob.title, "Senior Software Engineer");
    assert.equal(record.lastKnownJob.firstSeenAt, "2026-12-01T00:00:00Z");
  });

  it("transitions absent job on a successful board from active to missing", () => {
    const job = makeJob({
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T00:00:00Z",
    });
    const initial = createInitialJobLifecycleState([job], "2026-12-01T00:00:00Z");

    const next = reconcileJobLifecycle(
      initial,
      [],
      [{ id: "greenhouse:acme", source: "greenhouse" }],
      "2026-12-02T00:00:00Z",
    );

    const record = next.records[0];
    assert.equal(record.status, "missing");
    assert.equal(record.consecutiveMisses, 1);
    assert.equal(record.firstMissingAt, "2026-12-02T00:00:00Z");
    assert.equal(record.lastMissingAt, "2026-12-02T00:00:00Z");
    assert.equal(record.retiredAt, undefined);
  });

  it("does not increment consecutiveMisses or change status when board is omitted from successfulBoards", () => {
    const job = makeJob({
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T00:00:00Z",
    });
    const initial = createInitialJobLifecycleState([job], "2026-12-01T00:00:00Z");

    const afterFailedBoardRefresh = reconcileJobLifecycle(
      initial,
      [],
      [],
      "2026-12-02T00:00:00Z",
    );

    assert.equal(afterFailedBoardRefresh.records[0].status, "active");
    assert.equal(afterFailedBoardRefresh.records[0].consecutiveMisses, 0);
    assert.equal(afterFailedBoardRefresh.records[0].firstMissingAt, undefined);

    const missingOnce = reconcileJobLifecycle(
      afterFailedBoardRefresh,
      [],
      [{ id: "greenhouse:acme", source: "greenhouse" }],
      "2026-12-03T00:00:00Z",
    );
    assert.equal(missingOnce.records[0].status, "missing");
    assert.equal(missingOnce.records[0].consecutiveMisses, 1);

    const afterAnotherFailedRefresh = reconcileJobLifecycle(
      missingOnce,
      [],
      [],
      "2026-12-04T00:00:00Z",
    );
    assert.equal(afterAnotherFailedRefresh.records[0].status, "missing");
    assert.equal(afterAnotherFailedRefresh.records[0].consecutiveMisses, 1);
    assert.equal(
      afterAnotherFailedRefresh.records[0].lastMissingAt,
      "2026-12-03T00:00:00Z",
    );
  });

  it("does not age or retire absent listings on a sampled board", () => {
    const observed = makeJob({
      externalId: "100",
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T00:00:00Z",
    });
    const absent = makeJob({
      externalId: "200",
      title: "Data Engineer",
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T00:00:00Z",
    });
    const initial = createInitialJobLifecycleState(
      [observed, absent],
      "2026-12-01T00:00:00Z",
    );

    const next = reconcileJobLifecycle(
      initial,
      [observed],
      [
        {
          id: "greenhouse:acme",
          source: "greenhouse",
          complete: false,
        },
      ],
      "2026-12-02T00:00:00Z",
    );

    const absentRecord = next.records.find(
      (record) => record.externalId === "200",
    );

    assert.equal(absentRecord?.status, "active");
    assert.equal(absentRecord?.consecutiveMisses, 0);
    assert.equal(absentRecord?.firstMissingAt, undefined);
    assert.equal(absentRecord?.lastSeenAt, "2026-12-01T00:00:00Z");

    const observedRecord = next.records.find(
      (record) => record.externalId === "100",
    );
    assert.equal(observedRecord?.status, "active");
    assert.equal(observedRecord?.lastSeenAt, "2026-12-02T00:00:00Z");
  });

  it("requires BOTH >= 3 consecutive misses AND >= 14 days elapsed to retire", () => {
    const boards: SuccessfulBoard[] = [
      { id: "greenhouse:acme", source: "greenhouse" },
    ];
    const job = makeJob({
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T00:00:00Z",
    });

    // Case A: 3 consecutive misses within < 14 days stays missing
    let state = createInitialJobLifecycleState([job], "2026-12-01T00:00:00Z");
    state = reconcileJobLifecycle(state, [], boards, "2026-12-02T00:00:00Z");
    state = reconcileJobLifecycle(state, [], boards, "2026-12-03T00:00:00Z");
    state = reconcileJobLifecycle(state, [], boards, "2026-12-04T00:00:00Z");

    assert.equal(state.records[0].consecutiveMisses, 3);
    assert.equal(state.records[0].status, "missing");
    assert.equal(state.records[0].retiredAt, undefined);

    // Case B: >= 14 days elapsed with < 3 consecutive misses stays missing
    let sparseState = createInitialJobLifecycleState(
      [job],
      "2026-12-01T00:00:00Z",
    );
    sparseState = reconcileJobLifecycle(
      sparseState,
      [],
      boards,
      "2026-12-02T00:00:00Z",
    );
    sparseState = reconcileJobLifecycle(
      sparseState,
      [],
      boards,
      "2026-12-17T00:00:00Z",
    );

    assert.equal(sparseState.records[0].consecutiveMisses, 2);
    assert.equal(sparseState.records[0].status, "missing");
    assert.equal(sparseState.records[0].retiredAt, undefined);

    // Case C: 3rd miss on >= 14 days transitions to retired with retiredAt
    const retiredState = reconcileJobLifecycle(
      sparseState,
      [],
      boards,
      "2026-12-18T00:00:00Z",
    );

    assert.equal(retiredState.records[0].consecutiveMisses, 3);
    assert.equal(retiredState.records[0].status, "retired");
    assert.equal(retiredState.records[0].retiredAt, "2026-12-18T00:00:00Z");
  });

  it("reactivates both missing and retired jobs when re-observed and preserves original firstSeenAt", () => {
    const boards: SuccessfulBoard[] = [
      { id: "greenhouse:acme", source: "greenhouse" },
    ];
    const initialJob = makeJob({
      firstSeenAt: "2026-12-01T00:00:00Z",
      lastVerifiedAt: "2026-12-01T00:00:00Z",
    });

    // Reactivate from missing
    let missingState = createInitialJobLifecycleState(
      [initialJob],
      "2026-12-01T00:00:00Z",
    );
    missingState = reconcileJobLifecycle(
      missingState,
      [],
      boards,
      "2026-12-02T00:00:00Z",
    );
    assert.equal(missingState.records[0].status, "missing");

    const reobservedFromMissing = makeJob({
      title: "Software Engineer II",
      firstSeenAt: "2026-12-05T00:00:00Z",
      lastVerifiedAt: "2026-12-05T00:00:00Z",
    });
    const reactivatedFromMissing = reconcileJobLifecycle(
      missingState,
      [reobservedFromMissing],
      boards,
      "2026-12-05T00:00:00Z",
    );
    assert.equal(reactivatedFromMissing.records[0].status, "active");
    assert.equal(reactivatedFromMissing.records[0].consecutiveMisses, 0);
    assert.equal(reactivatedFromMissing.records[0].firstMissingAt, undefined);
    assert.equal(reactivatedFromMissing.records[0].lastMissingAt, undefined);
    assert.equal(reactivatedFromMissing.records[0].retiredAt, undefined);
    assert.equal(
      reactivatedFromMissing.records[0].firstSeenAt,
      "2026-12-01T00:00:00Z",
    );
    assert.equal(
      reactivatedFromMissing.records[0].lastKnownJob.firstSeenAt,
      "2026-12-01T00:00:00Z",
    );

    // Retire the job, then reactivate from retired
    let retiredState = reconcileJobLifecycle(
      reactivatedFromMissing,
      [],
      boards,
      "2026-12-06T00:00:00Z",
    );
    retiredState = reconcileJobLifecycle(
      retiredState,
      [],
      boards,
      "2026-12-10T00:00:00Z",
    );
    retiredState = reconcileJobLifecycle(
      retiredState,
      [],
      boards,
      "2026-12-21T00:00:00Z",
    );
    assert.equal(retiredState.records[0].status, "retired");
    assert.equal(retiredState.records[0].retiredAt, "2026-12-21T00:00:00Z");

    const reobservedFromRetired = makeJob({
      title: "Staff Software Engineer",
      firstSeenAt: "2026-12-25T00:00:00Z",
      lastVerifiedAt: "2026-12-25T00:00:00Z",
    });
    const reactivatedFromRetired = reconcileJobLifecycle(
      retiredState,
      [reobservedFromRetired],
      boards,
      "2026-12-25T00:00:00Z",
    );

    const record = reactivatedFromRetired.records[0];
    assert.equal(record.status, "active");
    assert.equal(record.consecutiveMisses, 0);
    assert.equal(record.firstMissingAt, undefined);
    assert.equal(record.lastMissingAt, undefined);
    assert.equal(record.retiredAt, undefined);
    assert.equal(record.firstSeenAt, "2026-12-01T00:00:00Z");
    assert.equal(record.lastSeenAt, "2026-12-25T00:00:00Z");
    assert.equal(record.lastKnownJob.firstSeenAt, "2026-12-01T00:00:00Z");
    assert.equal(record.lastKnownJob.title, "Staff Software Engineer");
  });

  it("enforces guardrails against timestamp regression, duplicate boards, unverified boards, source mismatches, and invalid prior state", () => {
    const job = makeJob({
      firstSeenAt: "2026-12-05T00:00:00Z",
      lastVerifiedAt: "2026-12-05T00:00:00Z",
    });
    const validState = createInitialJobLifecycleState(
      [job],
      "2026-12-05T00:00:00Z",
    );
    const boards: SuccessfulBoard[] = [
      { id: "greenhouse:acme", source: "greenhouse" },
    ];

    // Timestamp regression
    assert.throws(
      () =>
        reconcileJobLifecycle(
          validState,
          [job],
          boards,
          "2026-12-04T23:59:59Z",
        ),
      /timestamp regression/,
    );

    // Duplicate successfulBoards
    assert.throws(
      () =>
        reconcileJobLifecycle(
          validState,
          [job],
          [
            { id: "greenhouse:acme", source: "greenhouse" },
            { id: "greenhouse:acme", source: "greenhouse" },
          ],
          "2026-12-06T00:00:00Z",
        ),
      /Duplicate successful board IDs/,
    );

    // Fetched job belonging to unverified board
    assert.throws(
      () =>
        reconcileJobLifecycle(
          validState,
          [makeJob({ sourceBoardId: "greenhouse:other", externalId: "200" })],
          boards,
          "2026-12-06T00:00:00Z",
        ),
      /unverified board/,
    );

    // Source mismatch on fetched job
    assert.throws(
      () =>
        reconcileJobLifecycle(
          validState,
          [makeJob({ source: "lever" })],
          boards,
          "2026-12-06T00:00:00Z",
        ),
      /Source mismatch/,
    );

    // Source mismatch on prior record vs board
    assert.throws(
      () =>
        reconcileJobLifecycle(
          validState,
          [],
          [{ id: "greenhouse:acme", source: "lever" }],
          "2026-12-06T00:00:00Z",
        ),
      /Lifecycle source mismatch/,
    );

    // Invalid prior state invariant: active record with consecutiveMisses > 0
    const corruptActiveState: JobLifecycleState = {
      version: 1,
      updatedAt: "2026-12-05T00:00:00Z",
      records: [
        {
          ...validState.records[0],
          consecutiveMisses: 1,
        },
      ],
    };
    assert.throws(
      () =>
        reconcileJobLifecycle(
          corruptActiveState,
          [job],
          boards,
          "2026-12-06T00:00:00Z",
        ),
      /Active lifecycle record contains missing or retirement state/,
    );

    // Invalid prior state invariant: retired record missing retirement criteria
    const corruptRetiredState: JobLifecycleState = {
      version: 1,
      updatedAt: "2026-12-05T00:00:00Z",
      records: [
        {
          ...validState.records[0],
          status: "retired",
          consecutiveMisses: 1,
          firstMissingAt: "2026-12-05T00:00:00Z",
          lastMissingAt: "2026-12-05T00:00:00Z",
          retiredAt: "2026-12-05T00:00:00Z",
        },
      ],
    };
    assert.throws(
      () =>
        reconcileJobLifecycle(
          corruptRetiredState,
          [],
          boards,
          "2026-12-06T00:00:00Z",
        ),
      /Retired lifecycle record does not satisfy retirement policy/,
    );
  });
});
