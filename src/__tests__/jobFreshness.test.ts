import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  filterJobsByDefaultFreshness,
  getJobFreshness,
  getJobFreshnessForJob,
  type JobFreshness,
} from "../utils/jobFreshness.js";

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const REFERENCE_DATE = new Date("2026-12-08T12:00:00Z");

describe("getJobFreshness", () => {
  it("classifies boundary ages accurately with status, label, ageDays, and includeByDefault", () => {
    const cases: Array<{
      days: number;
      status: JobFreshness;
      label: string;
    }> = [
      { days: 0, status: "fresh", label: "Fresh" },
      { days: 30, status: "fresh", label: "Fresh" },
      { days: 31, status: "recent", label: "Recent" },
      { days: 60, status: "recent", label: "Recent" },
      { days: 61, status: "older", label: "Older" },
      { days: 90, status: "older", label: "Older" },
      { days: 91, status: "aged", label: "Aged" },
      { days: 180, status: "aged", label: "Aged" },
      { days: 181, status: "very-old", label: "Very old" },
      { days: 365, status: "very-old", label: "Very old" },
    ];

    for (const testCase of cases) {
      const postedAt = new Date(
        REFERENCE_DATE.getTime() - testCase.days * DAY_IN_MS,
      ).toISOString();

      const result = getJobFreshness(postedAt, REFERENCE_DATE);

      assert.deepEqual(result, {
        status: testCase.status,
        label: testCase.label,
        ageDays: testCase.days,
        includeByDefault: true,
      });
    }
  });

  it("returns unknown for missing, empty, invalid, future postedAt, or invalid asOf", () => {
    const expectedUnknown = {
      status: "unknown",
      label: "Date unknown",
      ageDays: null,
      includeByDefault: true,
    };

    assert.deepEqual(getJobFreshness(undefined, REFERENCE_DATE), expectedUnknown);
    assert.deepEqual(getJobFreshness("", REFERENCE_DATE), expectedUnknown);
    assert.deepEqual(
      getJobFreshness("not-a-date", REFERENCE_DATE),
      expectedUnknown,
    );
    assert.deepEqual(
      getJobFreshness("2027-01-01T00:00:00Z", REFERENCE_DATE),
      expectedUnknown,
    );
    assert.deepEqual(
      getJobFreshness("2026-12-01T00:00:00Z", new Date("invalid-as-of")),
      expectedUnknown,
    );
  });
});

describe("getJobFreshnessForJob", () => {
  it("delegates to getJobFreshness using job.postedAt", () => {
    const tenDaysAgo = new Date(
      REFERENCE_DATE.getTime() - 10 * DAY_IN_MS,
    ).toISOString();

    assert.deepEqual(
      getJobFreshnessForJob({ postedAt: tenDaysAgo }, REFERENCE_DATE),
      {
        status: "fresh",
        label: "Fresh",
        ageDays: 10,
        includeByDefault: true,
      },
    );

    assert.deepEqual(
      getJobFreshnessForJob({ postedAt: undefined }, REFERENCE_DATE),
      {
        status: "unknown",
        label: "Date unknown",
        ageDays: null,
        includeByDefault: true,
      },
    );
  });
});

describe("filterJobsByDefaultFreshness", () => {
  it("retains jobs included by default across freshness buckets and preserves extra fields", () => {
    const jobs = [
      {
        id: "fresh",
        postedAt: new Date(REFERENCE_DATE.getTime() - 5 * DAY_IN_MS).toISOString(),
      },
      {
        id: "very-old",
        postedAt: new Date(
          REFERENCE_DATE.getTime() - 200 * DAY_IN_MS,
        ).toISOString(),
      },
      {
        id: "unknown",
        postedAt: undefined,
      },
    ];

    const filtered = filterJobsByDefaultFreshness(jobs, REFERENCE_DATE);
    assert.deepEqual(
      filtered.map((job) => job.id),
      ["fresh", "very-old", "unknown"],
    );
  });
});
