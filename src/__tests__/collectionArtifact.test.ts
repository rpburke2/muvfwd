import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  ArtifactJob,
  ArtifactSourceResult,
  CollectionArtifact,
} from "../pipeline/collectionArtifact.js";

import {
  buildArtifactSourceConfigs,
  loadCollectionArtifact,
  mapArtifactJob,
  parseCollectionArtifact,
  validateCollectionArtifact,
} from "../pipeline/collectionArtifact.js";

import { checkJobQuality } from "../utils/jobQuality.js";

const GENERATED_AT = "2026-12-10T12:00:00.000Z";

function makeJob(
  overrides: Partial<ArtifactJob> = {},
): ArtifactJob {
  return {
    externalId: "job-1",
    source: "greenhouse",
    sourceBoardId: "greenhouse:acme",
    sourceBoardName: "Acme",
    title: "Platform Engineer",
    company: "Acme",
    url: "https://boards.example.com/acme/jobs/1",
    applicationUrl: "https://boards.example.com/acme/jobs/1/apply",
    location: "Remote",
    workplaceType: "remote",
    employmentType: "full-time",
    description: "Build reliable systems.",
    postedAt: "2026-12-09T09:00:00.000Z",
    updatedAt: null,
    salaryMin: 120000,
    salaryMax: 160000,
    salaryCurrency: "USD",
    department: "Engineering",
    tags: ["Python", "TypeScript", "Python"],
    raw: { provider: "greenhouse" },
    ...overrides,
  };
}

function makeSourceResult(
  overrides: Partial<ArtifactSourceResult> = {},
): ArtifactSourceResult {
  return {
    source: "greenhouse",
    sourceBoardId: "greenhouse:acme",
    sourceBoardName: "Acme",
    sourceType: "company-board",
    rank: 1,
    fullCoverage: true,
    status: "success",
    startedAt: "2026-12-10T11:59:00.000Z",
    finishedAt: "2026-12-10T11:59:01.000Z",
    durationMs: 1000,
    fetchedCount: 1,
    jobCount: 1,
    errors: [],
    warnings: [],
    ...overrides,
  };
}

function makeArtifact(
  overrides: Partial<CollectionArtifact> = {},
): CollectionArtifact {
  return {
    schemaVersion: 1,
    artifactType: "collection",
    collector: {
      name: "muvfwd-python-collector",
      version: "1.0.0",
    },
    generatedAt: GENERATED_AT,
    startedAt: "2026-12-10T11:59:00.000Z",
    finishedAt: GENERATED_AT,
    sourceResults: [makeSourceResult()],
    jobs: [makeJob()],
    ...overrides,
  };
}

describe("collection artifact contract", () => {
  it("accepts a valid collection artifact", () => {
    assert.deepEqual(validateCollectionArtifact(makeArtifact()), []);
  });

  it("rejects schema, timestamp, and source-result damage", () => {
    const artifact = makeArtifact({
      schemaVersion: 2,
      generatedAt: "not-a-date",
    } as Partial<CollectionArtifact>);

    artifact.sourceResults = [
      makeSourceResult({
        status: "success",
        fullCoverage: true,
        jobCount: 0,
        errors: [{ message: "unexpected" }],
      }),
    ];

    const errors = validateCollectionArtifact(artifact);

    assert.ok(errors.some((error) => error.includes("schemaVersion")));
    assert.ok(errors.some((error) => error.includes("generatedAt")));
    assert.ok(errors.some((error) => error.includes("success requires")));
    assert.ok(errors.some((error) => error.includes("must not carry")));
    assert.ok(
      errors.some((error) => error.includes("jobCount is 0")),
      "declared job count must match referenced jobs",
    );
  });

  it("rejects job records that do not match their source result", () => {
    const artifact = makeArtifact({
      jobs: [
        makeJob({
          source: "lever",
          sourceBoardId: "greenhouse:acme",
        }),
      ],
    });

    const errors = validateCollectionArtifact(artifact);

    assert.ok(errors.some((error) => error.includes("does not match")));
  });

  it("rejects full cover for a partial source", () => {
    const artifact = makeArtifact({
      sourceResults: [
        makeSourceResult({
          status: "partial",
          fullCoverage: true,
          warnings: ["one page failed"],
        }),
      ],
    });

    const errors = validateCollectionArtifact(artifact);

    assert.ok(errors.some((error) => error.includes("fullCoverage")));
  });

  it("skips an unknown provider source instead of importing it", () => {
    const artifact = makeArtifact();
    (artifact.sourceResults[0] as unknown as { source: string }).source =
      "unknown-provider";
    artifact.jobs[0].source = "unknown-provider";

    const { configs, warnings } = buildArtifactSourceConfigs(
      artifact,
      new Set(),
    );

    assert.equal(configs.length, 0);
    assert.ok(warnings.some((warning) => warning.includes("unsupported")));
  });

  it("drops a prohibited provider from an imported artifact", () => {
    const artifact = makeArtifact({
      sourceResults: [
        makeSourceResult({
          source: "remotive",
          sourceBoardId: "remotive:all",
          sourceBoardName: "Remotive",
        }),
      ],
      jobs: [
        makeJob({
          source: "remotive",
          sourceBoardId: "remotive:all",
          url: "https://remotive.com/remote-jobs/1",
          applicationUrl: "https://remotive.com/remote-jobs/1",
        }),
      ],
    });

    const { configs, warnings, errors } = buildArtifactSourceConfigs(
      artifact,
      new Set(),
    );

    assert.equal(configs.length, 0);
    assert.equal(errors.length, 0);
    assert.ok(
      warnings.some((warning) => warning.includes("prohibited")),
      warnings.join(" "),
    );
  });

  it("makes failed or partial sources that cannot be imported fatal", () => {
    const failed = buildArtifactSourceConfigs(
      makeArtifact({
        sourceResults: [
          makeSourceResult({
            source: "company",
            sourceBoardId: "unresolved:acme",
            sourceBoardName: "Acme",
            status: "failed",
            fullCoverage: false,
            fetchedCount: 0,
            jobCount: 0,
            errors: [{ message: "no public board found" }],
          }),
        ],
        jobs: [],
      }),
      new Set(),
    );

    assert.equal(failed.configs.length, 0);
    assert.equal(failed.warnings.length, 0);
    assert.ok(failed.errors.some((error) => error.includes("unsupported")));

    const partial = buildArtifactSourceConfigs(
      makeArtifact({
        sourceResults: [
          makeSourceResult({
            sourceBoardId: "acme",
            status: "partial",
            fullCoverage: false,
            warnings: ["page 2 failed"],
          }),
        ],
        jobs: [makeJob({ sourceBoardId: "acme" })],
      }),
      new Set(),
    );

    assert.equal(partial.configs.length, 0);
    assert.ok(
      partial.errors.some((error) => error.includes("board identity")),
    );
  });

  it("rejects inverted artifact and source timestamps", () => {
    const invertedArtifact = makeArtifact({
      startedAt: "2026-12-10T12:10:00.000Z",
    });

    assert.ok(
      validateCollectionArtifact(invertedArtifact).some((error) =>
        error.includes("startedAt must not be after finishedAt"),
      ),
    );

    const invertedSource = makeArtifact({
      sourceResults: [
        makeSourceResult({
          startedAt: "2026-12-10T12:10:00.000Z",
          finishedAt: "2026-12-10T11:59:00.000Z",
        }),
      ],
    });

    assert.ok(
      validateCollectionArtifact(invertedSource).some((error) =>
        error.includes("sourceResults[0].startedAt must not be after"),
      ),
    );
  });

  it("rejects source results that finish after the artifact was generated", () => {
    const artifact = makeArtifact({
      sourceResults: [
        makeSourceResult({
          startedAt: "2026-12-10T12:09:00.000Z",
          finishedAt: "2026-12-10T12:10:00.000Z",
        }),
      ],
    });

    assert.ok(
      validateCollectionArtifact(artifact).some((error) =>
        error.includes("finishedAt must not be after generatedAt"),
      ),
    );
  });

  it("rejects a fresh artifact whose source data is stale", () => {
    const artifact = makeArtifact({
      sourceResults: [
        makeSourceResult({
          startedAt: "2026-12-06T11:59:00.000Z",
          finishedAt: "2026-12-06T11:59:01.000Z",
        }),
      ],
    });

    assert.throws(
      () =>
        parseCollectionArtifact(artifact, {
          now: new Date("2026-12-10T12:01:00.000Z"),
        }),
      /source .* is stale/,
    );
  });

  it("rejects an artifact timestamped one minute in the future", () => {
    assert.throws(
      () =>
        parseCollectionArtifact(makeArtifact(), {
          now: new Date("2026-12-10T11:59:00.000Z"),
        }),
      /future/,
    );
  });

  it("rejects stale artifacts before they can be mistaken for fresh data", () => {
    assert.throws(
      () =>
        parseCollectionArtifact(makeArtifact(), {
          now: new Date("2026-12-12T12:00:01.000Z"),
        }),
      /stale/,
    );
  });

  it("rejects an artifact timestamped implausibly far in the future", () => {
    assert.throws(
      () =>
        parseCollectionArtifact(makeArtifact(), {
          now: new Date("2026-12-09T00:00:00.000Z"),
        }),
      /future/,
    );
  });
});

describe("collection artifact mapping", () => {
  it("preserves provider identity and useful listing fields", () => {
    const artifact = parseCollectionArtifact(makeArtifact(), {
      now: new Date("2026-12-10T13:00:00.000Z"),
    });

    const job = mapArtifactJob(artifact.jobs[0], artifact.generatedAt);

    assert.equal(job.id, "greenhouse:greenhouse:acme:job-1");
    assert.equal(job.externalId, "job-1");
    assert.equal(job.source, "greenhouse");
    assert.equal(job.sourceBoardId, "greenhouse:acme");
    assert.equal(job.company, "Acme");
    assert.equal(job.title, "Platform Engineer");
    assert.equal(job.description, "Build reliable systems.");
    assert.equal(job.location, "Remote");
    assert.deepEqual(job.locations, ["Remote"]);
    assert.equal(job.sourceUrl, "https://boards.example.com/acme/jobs/1");
    assert.equal(
      job.applicationUrl,
      "https://boards.example.com/acme/jobs/1/apply",
    );
    assert.equal(job.salaryMin, 120000);
    assert.equal(job.salaryMax, 160000);
    assert.equal(job.salaryCurrency, "USD");
    assert.deepEqual(job.tags, ["Python", "TypeScript"]);
    assert.equal(job.firstSeenAt, GENERATED_AT);
  });

  it("turns invalid workplace and employment values into unknown", () => {
    const job = mapArtifactJob(
      makeJob({
        workplaceType: "sometimes",
        employmentType: "gig",
      }),
      GENERATED_AT,
    );

    assert.equal(job.workplaceType, "unknown");
    assert.equal(job.employmentType, "unknown");
  });

  it("builds ingestion configs with complete coverage only for full boards", async () => {
    const artifact = makeArtifact();
    const { configs, warnings, errors } = buildArtifactSourceConfigs(
      artifact,
      new Set(),
    );

    assert.equal(warnings.length, 0);
    assert.equal(errors.length, 0);
    assert.equal(configs.length, 1);
    assert.equal(configs[0].origin, "python-artifact");
    assert.equal(configs[0].coverage, "complete");
    assert.equal(configs[0].id, "greenhouse:acme");
    assert.equal(configs[0].outputFile, "greenhouse-acme.json");

    const [job] = await configs[0].fetchJobs();
    assert.equal(job.firstSeenAt, GENERATED_AT);
    assert.equal(
      job.lastVerifiedAt,
      "2026-12-10T11:59:01.000Z",
      "artifact jobs keep the collector's provider-read time",
    );
  });

  it("treats partial sources as sampled and keeps their observed jobs", async () => {

    const artifact = makeArtifact({
      sourceResults: [
        makeSourceResult({
          status: "partial",
          fullCoverage: false,
          warnings: ["page 2 failed"],
        }),
      ],
    });

    const { configs } = buildArtifactSourceConfigs(artifact, new Set());

    assert.equal(configs[0].coverage, "sampled");
    assert.equal(configs[0].artifactStatus, "partial");
    assert.equal((await configs[0].fetchJobs()).length, 1);
  });

  it("keeps a genuinely empty company board complete", async () => {
    const artifact = makeArtifact({
      sourceResults: [
        makeSourceResult({
          status: "empty",
          fullCoverage: true,
          fetchedCount: 0,
          jobCount: 0,
          warnings: ["Source completed with zero jobs."],
        }),
      ],
      jobs: [],
    });

    const { configs } = buildArtifactSourceConfigs(artifact, new Set());

    assert.equal(configs[0].coverage, "complete");
    assert.equal((await configs[0].fetchJobs()).length, 0);
  });

  it("skips artifact boards already owned by native connectors", () => {
    const { configs, warnings } = buildArtifactSourceConfigs(
      makeArtifact(),
      new Set(["greenhouse:acme"]),
    );

    assert.equal(configs.length, 0);
    assert.ok(warnings.some((warning) => warning.includes("native")));
  });

  it("omits skipped sources but keeps failed sources for failure propagation", () => {
    const skipped = buildArtifactSourceConfigs(
      makeArtifact({
        sourceResults: [
          makeSourceResult({
            status: "skipped",
            fullCoverage: false,
            fetchedCount: 0,
            jobCount: 0,
            errors: [{ message: "missing credentials" }],
          }),
        ],
        jobs: [],
      }),
      new Set(),
    );

    assert.equal(skipped.configs.length, 0);
    assert.ok(skipped.warnings.some((warning) => warning.includes("skipped")));

    const failed = buildArtifactSourceConfigs(
      makeArtifact({
        sourceResults: [
          makeSourceResult({
            status: "failed",
            fullCoverage: false,
            fetchedCount: 0,
            jobCount: 0,
            errors: [{ message: "request failed" }],
          }),
        ],
        jobs: [],
      }),
      new Set(),
    );

    assert.equal(failed.configs.length, 1);
    assert.equal(failed.configs[0].artifactStatus, "failed");
  });
});

describe("collection artifact loading", () => {
  it("reports a missing artifact without treating it as an empty source", async () => {
    const directory = await mkdtemp(join(tmpdir(), "muvfwd-artifact-"));
    const missingPath = join(directory, "does-not-exist.json");

    try {
      const result = await loadCollectionArtifact(missingPath);

      assert.equal(result.status, "missing");
      assert.equal(result.artifact, null);
      assert.ok(
        result.warnings.some((warning) =>
          warning.includes("continuing with connector-backed sources"),
        ),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reports malformed JSON as invalid", async () => {
    const directory = await mkdtemp(join(tmpdir(), "muvfwd-artifact-"));
    const filePath = join(directory, "artifact.json");

    try {
      await writeFile(filePath, "{ not json", "utf-8");

      const result = await loadCollectionArtifact(filePath);

      assert.equal(result.status, "invalid");
      assert.equal(result.artifact, null);
      assert.match(result.error ?? "", /invalid JSON/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reports a structurally invalid artifact as invalid", async () => {
    const directory = await mkdtemp(join(tmpdir(), "muvfwd-artifact-"));
    const filePath = join(directory, "artifact.json");

    try {
      await writeFile(
        filePath,
        JSON.stringify({ schemaVersion: 1, artifactType: "collection" }),
        "utf-8",
      );

      const result = await loadCollectionArtifact(filePath);

      assert.equal(result.status, "invalid");
      assert.equal(result.artifact, null);
      assert.match(result.error ?? "", /failed validation/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reports a stale artifact as stale", async () => {
    const directory = await mkdtemp(join(tmpdir(), "muvfwd-artifact-"));
    const filePath = join(directory, "artifact.json");

    try {
      await writeFile(
        filePath,
        JSON.stringify(makeArtifact()),
        "utf-8",
      );

      const result = await loadCollectionArtifact(filePath, {
        now: new Date("2026-12-13T12:00:00.000Z"),
      });

      assert.equal(result.status, "stale");
      assert.equal(result.artifact, null);
      assert.match(result.error ?? "", /stale/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("loads a valid artifact", async () => {
    const directory = await mkdtemp(join(tmpdir(), "muvfwd-artifact-"));
    const filePath = join(directory, "artifact.json");

    try {
      await writeFile(
        filePath,
        JSON.stringify(makeArtifact()),
        "utf-8",
      );

      const result = await loadCollectionArtifact(filePath, {
        now: new Date("2026-12-10T13:00:00.000Z"),
      });

      assert.equal(result.status, "loaded");
      assert.equal(result.artifact?.jobs.length, 1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
