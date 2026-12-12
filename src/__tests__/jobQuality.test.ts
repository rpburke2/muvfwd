import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkJobQuality } from "../utils/jobQuality.js";

function makeRawJob(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "greenhouse-acme-100",
    externalId: "100",
    sourceBoardId: "greenhouse:acme",
    company: "Acme Corp",
    title: "Software Engineer",
    description: "Build scalable web services.",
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

describe("checkJobQuality", () => {
  it("accepts valid jobs and trims/normalizes string fields", () => {
    const report = checkJobQuality([
      makeRawJob({
        id: "  greenhouse-acme-100  ",
        externalId: "  100 ",
        sourceBoardId: "  greenhouse:acme  ",
        company: "  Acme Corp  ",
        title: "  Backend Engineer  ",
        location: "  New York, NY  ",
        locations: ["  New York, NY  "],
        description: "  Build APIs.  ",
        department: "  Engineering  ",
        requisitionId: "  REQ-42  ",
        originalUrl: "  https://acme.example.com/jobs/100  ",
      }),
    ]);

    assert.equal(report.rejected.length, 0);
    assert.equal(report.duplicates.length, 0);
    assert.equal(report.warnings.length, 0);
    assert.equal(report.accepted.length, 1);

    const job = report.accepted[0];
    assert.equal(job.id, "greenhouse-acme-100");
    assert.equal(job.externalId, "100");
    assert.equal(job.sourceBoardId, "greenhouse:acme");
    assert.equal(job.company, "Acme Corp");
    assert.equal(job.title, "Backend Engineer");
    assert.equal(job.location, "New York, NY");
    assert.equal(job.description, "Build APIs.");
    assert.equal(job.department, "Engineering");
    assert.equal(job.requisitionId, "REQ-42");
    assert.equal(job.originalUrl, "https://acme.example.com/jobs/100");
  });

  it("rejects non-object records and missing or invalid required fields", () => {
    const report = checkJobQuality([
      null,
      "not-an-object",
      ["array-record"],
      makeRawJob({
        id: "   ",
        externalId: "",
        company: "",
        title: "   ",
        applicationUrl: "",
        sourceUrl: "",
        source: "unknown-ats",
        firstSeenAt: "invalid-date",
        lastVerifiedAt: "",
      }),
    ]);

    assert.equal(report.accepted.length, 0);
    assert.equal(report.rejected.length, 4);

    assert.equal(report.rejected[0].jobId, "unknown");
    assert.deepEqual(report.rejected[0].errors, [
      "Job record must be a valid object.",
    ]);

    assert.equal(report.rejected[1].jobId, "unknown");
    assert.equal(report.rejected[2].jobId, "unknown");

    const fieldErrors = report.rejected[3].errors;
    assert.ok(fieldErrors.includes("Missing internal job ID."));
    assert.ok(fieldErrors.includes("Missing external job ID."));
    assert.ok(fieldErrors.includes("Missing company name."));
    assert.ok(fieldErrors.includes("Missing job title."));
    assert.ok(fieldErrors.includes("Missing application URL."));
    assert.ok(fieldErrors.includes("Missing source URL."));
    assert.ok(fieldErrors.includes("Unsupported job source."));
    assert.ok(fieldErrors.includes("Missing or invalid first-seen timestamp."));
    assert.ok(
      fieldErrors.includes("Missing or invalid last-verified timestamp."),
    );
  });

  it("rejects non-HTTP(S) URLs and URLs with embedded credentials", () => {
    const report = checkJobQuality([
      makeRawJob({
        id: "bad-js-url",
        externalId: "1",
        applicationUrl: "javascript:alert(1)",
        sourceUrl: "ftp://files.example.com/job",
      }),
      makeRawJob({
        id: "bad-cred-url",
        externalId: "2",
        applicationUrl: "https://user:pass@example.com/apply",
        sourceUrl: "https://user:pass@example.com/job",
      }),
    ]);

    assert.equal(report.accepted.length, 0);
    assert.equal(report.rejected.length, 2);

    assert.deepEqual(report.rejected[0].errors, [
      "Application URL must be a valid HTTP or HTTPS URL.",
      "Source URL must be a valid HTTP or HTTPS URL.",
    ]);
    assert.deepEqual(report.rejected[1].errors, [
      "Application URL must be a valid HTTP or HTTPS URL.",
      "Source URL must be a valid HTTP or HTTPS URL.",
    ]);
  });

  it("scopes duplicate detection to source:sourceBoardId:externalId", () => {
    const report = checkJobQuality([
      makeRawJob({
        id: "job-1",
        externalId: "shared-ext-1",
        source: "greenhouse",
        sourceBoardId: "greenhouse:board-a",
      }),
      makeRawJob({
        id: "job-2",
        externalId: "shared-ext-1",
        source: "greenhouse",
        sourceBoardId: "greenhouse:board-a",
      }),
      makeRawJob({
        id: "job-3",
        externalId: "shared-ext-1",
        source: "greenhouse",
        sourceBoardId: "greenhouse:board-b",
      }),
    ]);

    assert.equal(report.accepted.length, 2);
    assert.deepEqual(
      report.accepted.map((job) => job.id),
      ["job-1", "job-3"],
    );
    assert.deepEqual(report.duplicates, [
      { jobId: "job-2", duplicateOf: "job-1" },
    ]);
  });

  it("normalizes fields and emits warnings for invalid optional dates, salary, workplace/employment types, locations, and originalUrl", () => {
    const report = checkJobQuality([
      makeRawJob({
        id: "warn-1",
        externalId: "w-1",
        postedAt: "not-a-date",
        updatedAt: "still-bad",
        applicationDeadline: "",
        salaryMin: -100,
        salaryMax: 50000,
        salaryCurrency: "usd",
        salaryInterval: "year",
        location: "Austin, TX; remote",
        locations: ["Remote; San Francisco, CA; austin, tx"],
        workplaceType: "anywhere",
        employmentType: "freelance",
        originalUrl: "javascript:void(0)",
        sourceUrl: "https://boards.greenhouse.io/acme/jobs/w-1",
      }),
      makeRawJob({
        id: "warn-min-gt-max",
        externalId: "w-2",
        salaryMin: 180000,
        salaryMax: 120000,
        salaryCurrency: "usd",
        salaryInterval: "year",
      }),
      makeRawJob({
        id: "warn-bad-currency",
        externalId: "w-3",
        salaryMin: 100000,
        salaryMax: 150000,
        salaryCurrency: "USDD",
        salaryInterval: "year",
      }),
      makeRawJob({
        id: "warn-nonfinite",
        externalId: "w-4",
        salaryMin: Number.POSITIVE_INFINITY,
        salaryMax: 150000,
        salaryCurrency: "usd",
      }),
      makeRawJob({
        id: "valid-salary",
        externalId: "w-5",
        salaryMin: 120000,
        salaryMax: 160000,
        salaryCurrency: " usd ",
        salaryInterval: " year ",
      }),
    ]);

    assert.equal(report.rejected.length, 0);
    assert.equal(report.accepted.length, 5);

    const first = report.accepted[0];
    assert.equal(first.postedAt, undefined);
    assert.equal(first.updatedAt, undefined);
    assert.equal(first.applicationDeadline, undefined);
    assert.equal(first.salaryMin, undefined);
    assert.equal(first.salaryMax, undefined);
    assert.equal(first.salaryCurrency, undefined);
    assert.equal(first.salaryInterval, undefined);
    assert.deepEqual(first.locations, [
      "Austin, TX",
      "remote",
      "San Francisco, CA",
    ]);
    assert.equal(first.workplaceType, "unknown");
    assert.equal(first.employmentType, "unknown");
    assert.equal(first.originalUrl, "https://boards.greenhouse.io/acme/jobs/w-1");

    const firstWarnings = report.warnings.find((w) => w.jobId === "warn-1");
    assert.ok(firstWarnings);
    assert.ok(firstWarnings.warnings.includes("Invalid posted date removed."));
    assert.ok(firstWarnings.warnings.includes("Invalid updated date removed."));
    assert.ok(
      firstWarnings.warnings.includes("Invalid application deadline removed."),
    );
    assert.ok(
      firstWarnings.warnings.includes("Invalid salary information removed."),
    );
    assert.ok(
      firstWarnings.warnings.includes(
        "Invalid workplace type replaced with unknown.",
      ),
    );
    assert.ok(
      firstWarnings.warnings.includes(
        "Invalid employment type replaced with unknown.",
      ),
    );
    assert.ok(
      firstWarnings.warnings.includes(
        "Invalid original URL replaced with source URL.",
      ),
    );

    // Stripped invalid salaries for min > max, non-3-letter currency, non-finite
    for (const id of ["warn-min-gt-max", "warn-bad-currency", "warn-nonfinite"]) {
      const stripped = report.accepted.find((j) => j.id === id);
      assert.ok(stripped);
      assert.equal(stripped.salaryMin, undefined);
      assert.equal(stripped.salaryMax, undefined);
      assert.equal(stripped.salaryCurrency, undefined);
      assert.equal(stripped.salaryInterval, undefined);

      const warning = report.warnings.find((w) => w.jobId === id);
      assert.ok(warning);
      assert.ok(
        warning.warnings.includes("Invalid salary information removed."),
      );
    }

    // Valid salary currency uppercased and trimmed
    const validSalary = report.accepted.find((j) => j.id === "valid-salary");
    assert.ok(validSalary);
    assert.equal(validSalary.salaryMin, 120000);
    assert.equal(validSalary.salaryMax, 160000);
    assert.equal(validSalary.salaryCurrency, "USD");
    assert.equal(validSalary.salaryInterval, "year");
    assert.equal(
      report.warnings.find((w) => w.jobId === "valid-salary"),
      undefined,
    );
  });

  it("normalizes provider tags and removes invalid or duplicate entries", () => {
    const report = checkJobQuality([
      makeRawJob({
        id: "tags-1",
        externalId: "t-1",
        tags: [" Python ", "TypeScript", "python", "", 42, "AWS"],
      }),
      makeRawJob({
        id: "tags-2",
        externalId: "t-2",
        tags: "not-a-list",
      }),
    ]);

    assert.equal(report.rejected.length, 0);
    assert.deepEqual(report.accepted[0].tags, [
      "Python",
      "TypeScript",
      "AWS",
    ]);
    assert.equal(report.accepted[1].tags, undefined);

    const warnings = report.warnings.find((w) => w.jobId === "tags-1");
    assert.ok(warnings);
    assert.ok(warnings.warnings.includes("Invalid tag entry removed."));

    const invalidField = report.warnings.find((w) => w.jobId === "tags-2");
    assert.ok(invalidField);
    assert.ok(invalidField.warnings.includes("Invalid tags field removed."));
  });
});
