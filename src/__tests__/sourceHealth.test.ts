import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type {
  ArtifactSourceResult,
  CollectionArtifact,
} from "../pipeline/collectionArtifact.js";
import { buildArtifactSourceConfigs } from "../pipeline/collectionArtifact.js";
import { SOURCES, validateSourceRegistry } from "../pipeline/sourceConfig.js";
import {
  buildSourceHealthEntry,
  buildSourceHealthReport,
  publishThenWriteSourceHealth,
  SOURCE_HEALTH_SCHEMA_VERSION,
  type SourceHealthEntry,
  type SourceHealthResultInput,
  type SourceHealthSkippedSource,
} from "../pipeline/sourceHealth.js";

function makeEntry(
  overrides: Partial<SourceHealthEntry> = {},
): SourceHealthEntry {
  return {
    id: "greenhouse:acme",
    name: "Acme",
    source: "greenhouse",
    kind: "direct",
    status: "success",
    coverage: "complete",
    retrieved: 10,
    accepted: 10,
    rejected: 0,
    duplicates: 0,
    added: 2,
    changed: 1,
    retained: 7,
    active: 10,
    missing: 0,
    retired: 0,
    newlyMissing: 0,
    newlyRetired: 0,
    ...overrides,
  };
}

function makeResult(
  overrides: Partial<SourceHealthResultInput> = {},
): SourceHealthResultInput {
  return {
    boardId: "greenhouse:acme",
    updated: true,
    coverage: "complete",
    retrieved: 10,
    accepted: 10,
    rejected: 0,
    duplicates: 0,
    added: 2,
    changed: 1,
    retained: 7,
    ...overrides,
  };
}

function makeArtifactSource(
  source: string,
  sourceType: string,
  overrides: Partial<ArtifactSourceResult> = {},
): ArtifactSourceResult {
  return {
    source,
    sourceBoardId: `${source}:all`,
    sourceBoardName: source,
    sourceType,
    rank: sourceType === "company-board" ? 1 : 2,
    fullCoverage: sourceType === "company-board",
    status: "empty",
    startedAt: "2026-12-14T12:00:00.000Z",
    finishedAt: "2026-12-14T12:00:01.000Z",
    durationMs: 1000,
    fetchedCount: 0,
    jobCount: 0,
    errors: [],
    warnings: [],
    ...overrides,
  };
}

async function readProductionRegistry(): Promise<{
  companies: Array<{ name: string; ats: string; slug: string }>;
  feeds: string[];
}> {
  const companies = JSON.parse(
    await readFile(resolve("scrapers/companies.json"), "utf-8"),
  ) as Array<{ name: string; ats: string; slug: string }>;

  const sourcesPy = await readFile(
    resolve("scrapers/sources.py"),
    "utf-8",
  );

  const feeds: string[] = [];

  for (const match of sourcesPy.matchAll(/\bBoard\(([\s\S]*?)\)/g)) {
    const block = match[1] ?? "";

    // Optional sources require environment credentials and remain skipped.
    if (block.includes("env=")) {
      continue;
    }

    const key = block.match(/^\s*"([a-z0-9_-]+)"/);

    if (key?.[1]) {
      feeds.push(key[1]);
    }
  }

  return { companies, feeds };
}

describe("source health report", () => {
  it("summarizes direct boards and feeds separately", () => {
    const report = buildSourceHealthReport(
      [
        makeEntry(),
        makeEntry({
          id: "himalayas:all",
          name: "Himalayas",
          source: "himalayas",
          kind: "feed",
          coverage: "sampled",
        }),
        makeEntry({
          id: "lever:failed",
          name: "Failed Co",
          source: "lever",
          status: "failed",
          coverage: "sampled",
          error: "provider unavailable",
        }),
      ],
      "2026-12-14T12:05:00.000Z",
    );

    assert.equal(report.schemaVersion, SOURCE_HEALTH_SCHEMA_VERSION);
    assert.equal(report.generatedAt, "2026-12-14T12:05:00.000Z");
    assert.deepEqual(report.summary, {
      totalSources: 3,
      directBoards: 2,
      feeds: 1,
      successful: 2,
      failed: 1,
      skippedSources: 0,
    });
    assert.equal(report.sources[2]?.error, "provider unavailable");
  });

  it("treats a healthy sampled-empty result as success, not failure", () => {
    const config = SOURCES[0]!;
    const entry = buildSourceHealthEntry(
      config,
      makeResult({
        boardId: config.id,
        updated: false,
        coverage: "sampled",
        retrieved: 0,
        accepted: 0,
        added: 0,
        changed: 0,
        retained: 0,
      }),
      {
        active: 5,
        missing: 1,
        retired: 0,
        newlyMissing: 0,
        newlyRetired: 0,
      },
    );

    assert.equal(entry.status, "success");
    assert.equal(entry.coverage, "sampled");
    assert.equal(entry.error, undefined);
  });

  it("marks a result with a recorded source error as failed", () => {
    const config = SOURCES[0]!;
    const entry = buildSourceHealthEntry(
      config,
      makeResult({
        boardId: config.id,
        updated: false,
        error: "provider unavailable",
      }),
      {
        active: 0,
        missing: 0,
        retired: 0,
        newlyMissing: 0,
        newlyRetired: 0,
      },
    );

    assert.equal(entry.status, "failed");
    assert.equal(entry.error, "provider unavailable");
  });

  it("rejects configurations with no explicit source kind", () => {
    const config = {
      ...SOURCES[0]!,
      boardKind: undefined,
    };

    assert.throws(
      () =>
        buildSourceHealthEntry(config, makeResult({ boardId: config.id }), {
          active: 0,
          missing: 0,
          retired: 0,
          newlyMissing: 0,
          newlyRetired: 0,
        }),
      /has no valid boardKind/,
    );
  });

  it("lists skipped optional sources separately from board and feed totals", () => {
    const skipped: SourceHealthSkippedSource[] = [
      {
        id: "adzuna:all",
        name: "Adzuna",
        source: "adzuna",
        kind: "feed",
        reason: "Set ADZUNA_APP_ID, ADZUNA_APP_KEY to enable Adzuna.",
      },
    ];

    const report = buildSourceHealthReport(
      [makeEntry(), makeEntry({
        id: "himalayas:all",
        name: "Himalayas",
        source: "himalayas",
        kind: "feed",
        coverage: "sampled",
      })],
      "2026-12-14T12:05:00.000Z",
      skipped,
    );

    assert.equal(report.summary.directBoards, 1);
    assert.equal(report.summary.feeds, 1);
    assert.equal(report.summary.totalSources, 2);
    assert.equal(report.summary.skippedSources, 1);
    assert.deepEqual(report.skippedSources, skipped);
    assert.ok(
      report.sources.every((entry) => entry.id !== "adzuna:all"),
    );
  });

  it("rejects duplicate entries instead of double-counting", () => {
    assert.throws(
      () =>
        buildSourceHealthReport(
          [makeEntry(), makeEntry()],
          "2026-12-14T12:05:00.000Z",
        ),
      /duplicate board ID/,
    );
  });

  it("reports the production registry as 26 direct boards and 4 feeds", async () => {
    const { companies, feeds } = await readProductionRegistry();

    assert.equal(companies.length, 16);
    assert.deepEqual(
      companies.map((company) => [
        company.name,
        company.ats,
        company.slug,
      ]),
      [
        ["Figma", "greenhouse", "figma"],
        ["Stripe", "greenhouse", "stripe"],
        ["Airbnb", "greenhouse", "airbnb"],
        ["Duolingo", "greenhouse", "duolingo"],
        ["Discord", "greenhouse", "discord"],
        ["Webflow", "ashby", "webflow"],
        ["Asana", "greenhouse", "asana"],
        ["Linear", "ashby", "linear"],
        ["CircleCI", "greenhouse", "circleci"],
        ["Oddball", "greenhouse", "oddball"],
        ["Bitwarden", "greenhouse", "bitwarden"],
        ["Docker", "ashby", "docker"],
        ["6sense", "greenhouse", "6sense"],
        ["Mercury", "greenhouse", "mercury"],
        ["Upstart", "greenhouse", "upstart"],
        ["Smartsheet", "greenhouse", "smartsheet"],
      ],
    );
    assert.deepEqual(feeds, [
      "remoteok",
      "weworkremotely",
      "jobicy",
      "himalayas",
    ]);

    const sourceResults: ArtifactSourceResult[] = [
      ...companies.map((company) =>
        makeArtifactSource(company.ats, "company-board", {
          sourceBoardId: `${company.ats}:${company.slug}`,
          sourceBoardName: company.name,
        })
      ),
      ...feeds.map((feed) =>
        makeArtifactSource(feed, "job-board")
      ),
      // Optional credentialed sources are skipped when credentials are absent;
      // they must be listed separately rather than counted as active feeds.
      makeArtifactSource("adzuna", "aggregator", {
        status: "skipped",
        fullCoverage: false,
        errors: [{
          scope: "configuration",
          type: "MissingConfiguration",
          message: "Set ADZUNA_APP_ID, ADZUNA_APP_KEY to enable Adzuna.",
        }],
      }),
      makeArtifactSource("usajobs", "job-board", {
        status: "skipped",
        fullCoverage: false,
        errors: [{
          scope: "configuration",
          type: "MissingConfiguration",
          message: "Set USAJOBS_API_KEY, USAJOBS_EMAIL to enable USAJobs.",
        }],
      }),
    ];

    const artifact: CollectionArtifact = {
      schemaVersion: 1,
      artifactType: "collection",
      collector: { name: "muvfwd-python-collector", version: "1.0.0" },
      generatedAt: "2026-12-14T12:00:00.000Z",
      startedAt: "2026-12-14T11:59:00.000Z",
      finishedAt: "2026-12-14T12:00:00.000Z",
      sourceResults,
      jobs: [],
    };

    const artifactConfigs = buildArtifactSourceConfigs(
      artifact,
      new Set(SOURCES.map((config) => config.id)),
    );

    assert.deepEqual(artifactConfigs.errors, []);
    assert.equal(artifactConfigs.configs.length, 20);

    const registry = [...SOURCES, ...artifactConfigs.configs];
    assert.deepEqual(validateSourceRegistry(registry), []);

    const entries = registry.map((config) =>
      buildSourceHealthEntry(
        config,
        makeResult({ boardId: config.id }),
        {
          active: 0,
          missing: 0,
          retired: 0,
          newlyMissing: 0,
          newlyRetired: 0,
        },
      )
    );

    const skippedSources: SourceHealthSkippedSource[] = sourceResults
      .filter((result) => result.status === "skipped")
      .map((result) => ({
        id: result.sourceBoardId,
        name: result.sourceBoardName,
        source: result.source,
        kind: "feed",
        reason: result.errors[0]?.message ?? "skipped",
      }));

    const report = buildSourceHealthReport(
      entries,
      "2026-12-14T12:05:00.000Z",
      skippedSources,
    );

    assert.equal(report.summary.directBoards, 26);
    assert.equal(report.summary.feeds, 4);
    assert.equal(report.summary.totalSources, 30);
    assert.equal(report.summary.skippedSources, 2);
    assert.equal(
      report.sources.filter((entry) => entry.kind === "feed").length,
      4,
    );
    assert.equal(
      report.sources.filter((entry) => entry.kind === "direct").length,
      26,
    );
    assert.deepEqual(
      report.skippedSources.map((entry) => entry.id).sort(),
      ["adzuna:all", "usajobs:all"],
    );
  });
});

describe("source health publishing isolation", () => {
  async function makeWorkspace(): Promise<{
    directory: string;
    jobFile: string;
    lifecycleFile: string;
    healthFile: string;
  }> {
    const directory = await mkdtemp(join(tmpdir(), "muvfwd-health-"));
    return {
      directory,
      jobFile: join(directory, "jobs.json"),
      lifecycleFile: join(directory, "job-lifecycle.json"),
      healthFile: join(directory, "source-health.json"),
    };
  }

  it("keeps published job and lifecycle files when report building fails", async () => {
    const workspace = await makeWorkspace();

    try {
      const publish = async () => {
        await writeFile(workspace.jobFile, "jobs", "utf-8");
        await writeFile(workspace.lifecycleFile, "lifecycle", "utf-8");
      };

      const errors: string[] = [];
      const outcome = await publishThenWriteSourceHealth(
        publish,
        workspace.healthFile,
        () => {
          throw new Error("diagnostic build failed");
        },
        { onError: (message) => errors.push(message) },
      );

      assert.deepEqual(outcome, {
        written: false,
        error: "diagnostic build failed",
      });
      assert.deepEqual(errors, ["diagnostic build failed"]);
      assert.equal(await readFile(workspace.jobFile, "utf-8"), "jobs");
      assert.equal(
        await readFile(workspace.lifecycleFile, "utf-8"),
        "lifecycle",
      );
      await assert.rejects(readFile(workspace.healthFile, "utf-8"));
    } finally {
      await rm(workspace.directory, { recursive: true, force: true });
    }
  });

  it("keeps published files when the report cannot be written", async () => {
    const workspace = await makeWorkspace();

    try {
      const publish = async () => {
        await writeFile(workspace.jobFile, "jobs", "utf-8");
        await writeFile(workspace.lifecycleFile, "lifecycle", "utf-8");
      };

      // An existing directory at the target path forces the atomic rename to fail.
      await mkdir(workspace.healthFile);

      const outcome = await publishThenWriteSourceHealth(
        publish,
        workspace.healthFile,
        () => buildSourceHealthReport([makeEntry()], "2026-12-14T12:05:00.000Z"),
      );

      assert.equal(outcome.written, false);
      assert.ok(outcome.error);
      assert.equal(await readFile(workspace.jobFile, "utf-8"), "jobs");
      assert.equal(
        await readFile(workspace.lifecycleFile, "utf-8"),
        "lifecycle",
      );

      const leftovers = (await readdir(workspace.directory)).filter(
        (name) => name.endsWith(".tmp"),
      );
      assert.deepEqual(leftovers, []);
    } finally {
      await rm(workspace.directory, { recursive: true, force: true });
    }
  });

  it("writes the report only after publishing succeeds", async () => {
    const workspace = await makeWorkspace();

    try {
      const order: string[] = [];

      const outcome = await publishThenWriteSourceHealth(
        async () => {
          order.push("publish");
          await writeFile(workspace.jobFile, "jobs", "utf-8");
        },
        workspace.healthFile,
        () => {
          order.push("report");
          return buildSourceHealthReport(
            [makeEntry()],
            "2026-12-14T12:05:00.000Z",
          );
        },
      );

      assert.deepEqual(outcome, { written: true });
      assert.deepEqual(order, ["publish", "report"]);
      assert.equal(await readFile(workspace.jobFile, "utf-8"), "jobs");

      const written = JSON.parse(
        await readFile(workspace.healthFile, "utf-8"),
      ) as { schemaVersion: number; summary: { totalSources: number } };

      assert.equal(written.schemaVersion, SOURCE_HEALTH_SCHEMA_VERSION);
      assert.equal(written.summary.totalSources, 1);
    } finally {
      await rm(workspace.directory, { recursive: true, force: true });
    }
  });

  it("still propagates publish failures unchanged", async () => {
    const workspace = await makeWorkspace();

    try {
      await assert.rejects(
        publishThenWriteSourceHealth(
          async () => {
            throw new Error("publish transaction failed");
          },
          workspace.healthFile,
          () => buildSourceHealthReport([makeEntry()], "2026-12-14T12:05:00.000Z"),
        ),
        /publish transaction failed/,
      );
      await assert.rejects(readFile(workspace.healthFile, "utf-8"));
    } finally {
      await rm(workspace.directory, { recursive: true, force: true });
    }
  });
});
