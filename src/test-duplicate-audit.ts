
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { Job } from "./types/job.js";

interface Match {
  reason: string;
  jobs: Job[];
}

const INPUT_FILE = resolve("output/all-jobs.json");

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeUrl(value: string): string | null {
  try {
    const url = new URL(value);

    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      return null;
    }

    url.hash = "";

    // Remove common tracking parameters, but preserve
    // parameters that may identify a particular job.
    for (const key of [...url.searchParams.keys()]) {
      const normalizedKey = key.toLowerCase();

      if (
        normalizedKey.startsWith("utm_") ||
        ["gh_src", "lever-source", "source", "ref"].includes(
          normalizedKey
        )
      ) {
        url.searchParams.delete(key);
      }
    }

    url.searchParams.sort();

    url.hostname = url.hostname.toLowerCase();

    if (url.pathname.length > 1) {
      url.pathname = url.pathname.replace(/\/+$/, "");
    }

    return url.toString();
  } catch {
    return null;
  }
}

function getLocations(job: Job): string[] {
  const values = [
    job.location,
    ...(Array.isArray(job.locations) ? job.locations : []),
  ];

  return [...new Set(
    values
      .filter((value): value is string =>
        typeof value === "string" && value.trim().length > 0
      )
      .map(normalizeText)
      .filter(Boolean)
  )];
}

function addToGroup(
  groups: Map<string, Job[]>,
  key: string,
  job: Job
): void {
  const existing = groups.get(key) ?? [];
  existing.push(job);
  groups.set(key, existing);
}

function findCrossSourceGroups(
  groups: Map<string, Job[]>,
  reason: string
): Match[] {
  return [...groups.values()]
    .filter((jobs) =>
      new Set(jobs.map((job) => job.source)).size > 1
    )
    .map((jobs) => ({
      reason,
      jobs,
    }));
}

function describeMatch(match: Match): void {
  console.log(`\nMatch type: ${match.reason}`);

  for (const job of match.jobs) {
    console.log(
      `  ${job.source.padEnd(12)} | ${job.company} | ${job.title}`
    );
    console.log(`  Location: ${job.location || "Unknown"}`);
    console.log(`  Apply URL: ${job.applicationUrl}`);
    console.log(`  ID: ${job.id}`);
  }
}

async function main(): Promise<void> {
  console.log("\nMuvFwd cross-source duplicate audit\n");

  const raw = await readFile(INPUT_FILE, "utf-8");
  const data: unknown = JSON.parse(raw);

  if (!Array.isArray(data)) {
    throw new Error("Combined dataset is not a JSON array.");
  }

  const jobs = data as Job[];

  const urlGroups = new Map<string, Job[]>();
  const titleLocationGroups = new Map<string, Job[]>();

  for (const job of jobs) {
    const normalizedUrl = normalizeUrl(job.applicationUrl);

    if (normalizedUrl) {
      addToGroup(urlGroups, normalizedUrl, job);
    }

    const company = normalizeText(job.company);
    const title = normalizeText(job.title);

    if (!company || !title) continue;

    for (const location of getLocations(job)) {
      const key = `${company}|${title}|${location}`;

      addToGroup(titleLocationGroups, key, job);
    }
  }

  const urlMatches = findCrossSourceGroups(
    urlGroups,
    "Exact normalized application URL"
  );

  const titleLocationMatches = findCrossSourceGroups(
    titleLocationGroups,
    "Exact company + title + location"
  );

  console.log(`Jobs audited: ${jobs.length}`);
  console.log(`Application URL matches: ${urlMatches.length}`);
  console.log(
    `Company/title/location matches: ${titleLocationMatches.length}`
  );

  const allMatches = [
    ...urlMatches,
    ...titleLocationMatches,
  ];

  console.log(`\nTotal potential match groups: ${allMatches.length}`);

  if (allMatches.length === 0) {
    console.log("\nNo cross-source matches found.");
  } else {
    console.log("\n--- POTENTIAL MATCHES ---");

    for (const match of allMatches.slice(0, 30)) {
      describeMatch(match);
    }

    if (allMatches.length > 30) {
      console.log(
        `\nShowing first 30 of ${allMatches.length} match groups.`
      );
    }
  }

  console.log("\n--- AUDIT COMPLETE ---");
  console.log("No records were changed or deleted.\n");
}

main().catch((error: unknown) => {
  console.error("\nDuplicate audit failed:");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
