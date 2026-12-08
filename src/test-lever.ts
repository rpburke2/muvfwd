
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { fetchLeverJobs } from "./connectors/lever.js";
import { checkJobQuality } from "./utils/jobQuality.js";

async function main(): Promise<void> {
  const companySlug = "palantir";
  const companyName = "Palantir";

  console.log("\nMuvFwd Lever connector test starting...\n");

  console.log(`Fetching Lever jobs for ${companySlug}...`);

  const fetchedJobs = await fetchLeverJobs(
    companySlug,
    companyName
  );

  console.log(`Jobs retrieved: ${fetchedJobs.length}`);

  const qualityReport = checkJobQuality(fetchedJobs);

  console.log("\n--- JOB QUALITY REPORT ---");
  console.log(`Jobs accepted: ${qualityReport.accepted.length}`);
  console.log(`Jobs rejected: ${qualityReport.rejected.length}`);
  console.log(`Duplicates detected: ${qualityReport.duplicates.length}`);
  console.log(`Jobs with warnings: ${qualityReport.warnings.length}`);

  if (qualityReport.rejected.length > 0) {
    console.log("\n--- REJECTED JOBS ---");

    for (const rejected of qualityReport.rejected) {
      console.log(`Job: ${rejected.jobId}`);

      for (const error of rejected.errors) {
        console.log(`  - ${error}`);
      }
    }
  }

  if (qualityReport.duplicates.length > 0) {
    console.log("\n--- DUPLICATE JOBS ---");

    for (const duplicate of qualityReport.duplicates) {
      console.log(
        `${duplicate.jobId} duplicates ${duplicate.duplicateOf}`
      );
    }
  }

  if (qualityReport.warnings.length > 0) {
    console.log("\n--- JOB WARNINGS ---");

    for (const warning of qualityReport.warnings) {
      console.log(`Job: ${warning.jobId}`);

      for (const message of warning.warnings) {
        console.log(`  - ${message}`);
      }
    }
  }

  const outputDirectory = resolve("output");
  const outputFile = resolve(
    outputDirectory,
    `lever-${companySlug}.json`
  );

  await mkdir(outputDirectory, { recursive: true });

  await writeFile(
    outputFile,
    JSON.stringify(qualityReport.accepted, null, 2),
    "utf-8"
  );

  console.log("\n--- LEVER TEST COMPLETE ---");
  console.log(`Company: ${companyName}`);
  console.log(`Jobs saved: ${qualityReport.accepted.length}`);
  console.log(`Jobs with warnings: ${qualityReport.warnings.length}`);
  console.log(`Jobs saved to: ${outputFile}`);

  console.log("\nLever connector test finished successfully.\n");
}

main().catch((error: unknown) => {
  console.error("\nLever connector test failed:");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
