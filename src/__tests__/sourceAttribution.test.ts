import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { Job } from "../types/job.js";
import { getRequiredSourceAttribution } from "../utils/sourceAttribution.js";

function makeJob(source: Job["source"], sourceUrl: string): Job {
  return {
    id: "test-1",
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
    sourceUrl,
    originalUrl: sourceUrl,
    applicationUrl: sourceUrl,
  };
}

describe("getRequiredSourceAttribution", () => {
  it("returns the required visible credit for attributed feeds", () => {
    const cases = [
      ["remotive", "Remotive", "https://remotive.com/remote-jobs/1"],
      ["remoteok", "Remote OK", "https://remoteok.com/remote-jobs/1"],
      [
        "weworkremotely",
        "We Work Remotely",
        "https://weworkremotely.com/remote-jobs/1",
      ],
      ["jobicy", "Jobicy", "https://jobicy.com/jobs/1"],
      [
        "himalayas",
        "Himalayas",
        "https://himalayas.app/companies/example/jobs/1",
      ],
    ] as const;

    for (const [source, label, href] of cases) {
      assert.deepEqual(getRequiredSourceAttribution(makeJob(source, href)), {
        label,
        href,
      });
    }
  });

  it("uses the Himalayas site when the job URL is absent", () => {
    assert.deepEqual(
      getRequiredSourceAttribution(makeJob("himalayas", "")),
      {
        label: "Himalayas",
        href: "https://himalayas.app",
      },
    );
  });

  it("does not add a blanket source label to direct employer boards", () => {
    for (const source of ["greenhouse", "lever", "ashby"] as const) {
      assert.equal(
        getRequiredSourceAttribution(
          makeJob(source, "https://example.com/jobs/1"),
        ),
        null,
      );
    }
  });
});
