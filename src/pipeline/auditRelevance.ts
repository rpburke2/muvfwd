
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { Job } from "../types/job.js";
import { classifyJobs } from "../utils/jobRelevance.js";

interface EmployerSummary {
  relevant: number;
  review: number;
  excluded: number;
}

// Broad signals for finding possible false negatives.
// These do not change a job's classification.
const POSSIBLE_FALSE_NEGATIVE =
  /\b(engineer|engineering|developer|development|technical|technology|software|platform|infrastructure|cloud|security|data|analytics|design|ux|product|systems|support|solutions|automation|machine learning|research engineer|forward deployed|implementation|architecture|qa|quality assurance|it specialist|network)\b/i;

async function main(): Promise<void> {
  const inputPath = resolve("output", "all-jobs.json");

  console.log("\nMuvFwd relevance audit starting...\n");

  let jobs: Job[];

  try {
    const contents = await readFile(inputPath, "utf8");
    const parsed: unknown = JSON.parse(contents);

    if (!Array.isArray(parsed)) {
      throw new Error("Combined job dataset must contain an array.");
    }

    jobs = parsed as Job[];
  } catch (error) {
    console.error("Could not read the combined job dataset.");

    if (error instanceof Error) {
      console.error(error.message);
    }

    process.exitCode = 1;
    return;
  }

  const classifiedJobs = classifyJobs(jobs);

  const totals: EmployerSummary = {
    relevant: 0,
    review: 0,
    excluded: 0,
  };

  const employers = new Map<string, EmployerSummary>();
  const careerAreas = new Map<string, number>();

  for (const job of classifiedJobs) {
    const status = job.relevanceStatus;

    totals[status]++;

    const employer = job.company || "Unknown employer";

    const summary = employers.get(employer) ?? {
      relevant: 0,
      review: 0,
      excluded: 0,
    };

    summary[status]++;
    employers.set(employer, summary);

    if (job.careerArea) {
      careerAreas.set(
        job.careerArea,
        (careerAreas.get(job.careerArea) ?? 0) + 1
      );
    }
  }

  console.log("========================================");
  console.log("          RELEVANCE SUMMARY");
  console.log("========================================");
  console.log(`Total listings: ${classifiedJobs.length}`);
  console.log(`Relevant:       ${totals.relevant}`);
  console.log(`Needs review:   ${totals.review}`);
  console.log(`Excluded:       ${totals.excluded}`);

  console.log("\n========================================");
  console.log("          EMPLOYER BREAKDOWN");
  console.log("========================================");

  const employerRows = [...employers.entries()]
    .sort(([a], [b]) => a.localeCompare(b));

  for (const [employer, summary] of employerRows) {
    console.log(`\n${employer}`);
    console.log(`  Relevant: ${summary.relevant}`);
    console.log(`  Review:   ${summary.review}`);
    console.log(`  Excluded: ${summary.excluded}`);
  }

  console.log("\n========================================");
  console.log("          CAREER AREA BREAKDOWN");
  console.log("========================================");

  const careerRows = [...careerAreas.entries()]
    .sort(([, a], [, b]) => b - a);

  for (const [area, count] of careerRows) {
    console.log(`${area}: ${count}`);
  }

  const reviewJobs = classifiedJobs
    .filter((job) => job.relevanceStatus === "review")
    .sort((a, b) => {
      const companyComparison = a.company.localeCompare(b.company);
      return companyComparison !== 0
        ? companyComparison
        : a.title.localeCompare(b.title);
    });

  console.log("\n========================================");
  console.log("          JOBS NEEDING REVIEW");
  console.log("========================================");

  console.log(`Total: ${reviewJobs.length}`);

  for (const job of reviewJobs) {
    console.log(
      `${job.company} | ${job.title} | ${job.department ?? "No department"}`
    );
  }

  const possibleFalseNegatives = classifiedJobs
    .filter((job) => {
      if (job.relevanceStatus !== "excluded") return false;

      const searchableText =
        `${job.title} ${job.department ?? ""}`;

      return POSSIBLE_FALSE_NEGATIVE.test(searchableText);
    })
    .sort((a, b) => {
      const companyComparison = a.company.localeCompare(b.company);
      return companyComparison !== 0
        ? companyComparison
        : a.title.localeCompare(b.title);
    });

  console.log("\n========================================");
  console.log("     EXCLUDED JOBS WORTH REVIEWING");
  console.log("========================================");

  console.log(`Potential false negatives: ${possibleFalseNegatives.length}`);

  for (const job of possibleFalseNegatives) {
    console.log(
      `${job.company} | ${job.title} | ${job.department ?? "No department"}`
    );
  }

  console.log("\n========================================");
  console.log("          AUDIT COMPLETE");
  console.log("========================================");
  console.log("No source files or job datasets were modified.");
}

main().catch((error: unknown) => {
  console.error("\nRelevance audit failed.");

  if (error instanceof Error) {
    console.error(error.message);
  }

  process.exitCode = 1;
});
