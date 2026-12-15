import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { Job } from "../types/job.js";
import type { SourceConfig } from "../pipeline/sourceConfig.js";
import {
  getSourceCompliance,
  getSourceEligibilityError,
  isApprovedSource,
  loadSourceComplianceRegistry,
  partitionJobsBySourceEligibility,
} from "../pipeline/sourceCompliance.js";
import { validateSourceRegistry } from "../pipeline/sourceConfig.js";
import { getRequiredSourceAttribution } from "../utils/sourceAttribution.js";

function makeJob(source: Job["source"]): Job {
  const url = "https://example.com/jobs/1";

  return {
    id: `${source}:board:1`,
    externalId: "1",
    company: "Example",
    title: "Engineer",
    description: "",
    location: "Remote",
    locations: ["Remote"],
    workplaceType: "remote",
    employmentType: "full-time",
    firstSeenAt: "2026-12-01T00:00:00Z",
    lastVerifiedAt: "2026-12-01T00:00:00Z",
    source,
    sourceUrl: url,
    originalUrl: url,
    applicationUrl: url,
  };
}

function makeConfig(
  source: Job["source"],
  boardToken: string,
): SourceConfig {
  return {
    id: `${source}:${boardToken}`,
    name: "Test Company",
    source,
    boardToken,
    outputFile: `${source}-${boardToken}.json`,
    fetchJobs: async () => [makeJob(source)],
    origin: "python-artifact",
    coverage: "complete",
    boardKind: "feed",
    artifactStatus: "success",
  };
}

describe("source compliance registry", () => {
  it("approves every active provider and records a decision for each", () => {
    const registry = loadSourceComplianceRegistry();

    for (const source of [
      "greenhouse",
      "lever",
      "ashby",
      "remoteok",
      "weworkremotely",
      "jobicy",
      "himalayas",
    ]) {
      assert.equal(isApprovedSource(source), true, `${source} must be approved`);
    }

    for (const [source, record] of registry) {
      assert.ok(record.displayName.trim(), `${source} needs a display name`);
      assert.ok(record.termsUrl.trim(), `${source} needs a terms URL`);
      assert.ok(record.evidence.trim(), `${source} needs written evidence`);
      assert.ok(
        record.applicationLinkPolicy.trim(),
        `${source} needs an application-link policy`,
      );
      assert.ok(
        record.reviewNotes?.trim(),
        `${source} needs review notes`,
      );

      if (record.status === "approved") {
        assert.ok(
          record.reviewedAt,
          `${source} cannot be approved without a review date`,
        );
      }
    }
  });

  it("keeps Remotive prohibited even though it requires attribution", () => {
    const record = getSourceCompliance("remotive");

    assert.equal(record?.status, "prohibited");
    assert.equal(record?.decision, "remove");
    assert.equal(isApprovedSource("remotive"), false);
    assert.match(
      String(getSourceEligibilityError("remotive")),
      /prohibited by its published terms/,
    );
  });

  it("treats a source with no entry as unreviewed instead of permitted", () => {
    assert.equal(getSourceCompliance("mystery-board"), undefined);
    assert.equal(isApprovedSource("mystery-board"), false);
    assert.match(
      String(getSourceEligibilityError("mystery-board")),
      /no documented compliance review/,
    );
  });

  it("blocks inactive providers whose permission is unresolved", () => {
    for (const source of [
      "workable",
      "personio",
      "teamtailor",
      "recruitee",
      "smartrecruiters",
      "adzuna",
      "usajobs",
    ]) {
      assert.equal(
        getSourceCompliance(source)?.status,
        "unresolved",
        `${source} must stay unresolved`,
      );
      assert.equal(isApprovedSource(source), false);
      assert.match(
        String(getSourceEligibilityError(source)),
        /unresolved compliance status/,
      );
    }
  });
});

describe("publication source eligibility", () => {
  it("drops prohibited and unresolved sources from the public feed", () => {
    const jobs = [
      makeJob("greenhouse"),
      makeJob("remoteok"),
      makeJob("remotive"),
      makeJob("remotive"),
      makeJob("workable"),
    ];

    const partition = partitionJobsBySourceEligibility(jobs);

    assert.deepEqual(
      partition.jobs.map((job) => job.source),
      ["greenhouse", "remoteok"],
    );
    assert.deepEqual(partition.unreviewedSources, []);
    assert.deepEqual(
      partition.excluded.map((entry) => [
        entry.source,
        entry.status,
        entry.count,
      ]),
      [
        ["remotive", "prohibited", 2],
        ["workable", "unresolved", 1],
      ],
    );
  });

  it("reports unreviewed sources separately so publishing can fail closed", () => {
    const partition = partitionJobsBySourceEligibility([
      makeJob("greenhouse"),
      makeJob("unknownsource" as Job["source"]),
    ]);

    assert.deepEqual(
      partition.jobs.map((job) => job.source),
      ["greenhouse"],
    );
    assert.deepEqual(partition.unreviewedSources, ["unknownsource"]);
  });
});

describe("source registry compliance enforcement", () => {
  it("accepts a working connector only when its source is approved", () => {
    assert.deepEqual(
      validateSourceRegistry([makeConfig("greenhouse", "acme")]),
      [],
    );
  });

  it("rejects a prohibited source even when its connector works", () => {
    const errors = validateSourceRegistry([makeConfig("remotive", "all")]);

    assert.ok(
      errors.some((error) => error.includes("prohibited by its published terms")),
      errors.join(" "),
    );
  });

  it("rejects unresolved and unreviewed sources", () => {
    const unresolved = validateSourceRegistry([makeConfig("workable", "acme")]);
    assert.ok(
      unresolved.some((error) => error.includes("unresolved compliance status")),
      unresolved.join(" "),
    );

    const unreviewed = validateSourceRegistry([
      makeConfig("unknownsource" as Job["source"], "acme"),
    ]);
    assert.ok(
      unreviewed.some((error) =>
        error.includes("no documented compliance review"),
      ),
      unreviewed.join(" "),
    );
  });
});

describe("attribution metadata", () => {
  it("matches the registry requirement for every recorded provider", () => {
    for (const [source, record] of loadSourceComplianceRegistry()) {
      const attribution = getRequiredSourceAttribution(
        makeJob(source as Job["source"]),
      );

      assert.equal(
        attribution !== null,
        record.attributionRequired,
        `${source} attribution requirement must match the registry`,
      );

      if (attribution) {
        assert.equal(
          attribution.label,
          record.attributionLabel,
          `${source} attribution label must match the registry`,
        );
      }
    }
  });

  it("does not add a blanket label to direct employer boards", () => {
    for (const source of ["greenhouse", "lever", "ashby"] as const) {
      assert.equal(getSourceCompliance(source)?.attributionRequired, false);
      assert.equal(getRequiredSourceAttribution(makeJob(source)), null);
    }
  });
});
