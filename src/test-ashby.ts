
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { fetchAshbyJobs } from "./connectors/ashby.js";
import { checkJobQuality } from "./utils/jobQuality.js";

async function main(): Promise<void> {
  console.log("\nMuvFwd Ashby connector test starting...\n");

  const companySlug = "ramp";
  const companyName = "Ramp";

  console.log(`Fetching Ashby jobs for ${companySlug}...`);

  const fetchedJobs = await fetchAshbyJobs(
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

  const outputDirectory = resolve("output");
  const outputFile = resolve(
    outputDirectory,
    `ashby-${companySlug}.json`
  );

  await mkdir(outputDirectory, { recursive: true });

  await writeFile(
    outputFile,
    JSON.stringify(qualityReport.accepted, null, 2),
    "utf-8"
  );

  console.log("\n--- ASHBY TEST COMPLETE ---");
  console.log(
    `Company: ${qualityReport.accepted[0]?.company ?? companyName}`
  );
  console.log(`Jobs saved: ${qualityReport.accepted.length}`);
  console.log(`Jobs with warnings: ${qualityReport.warnings.length}`);
  console.log(`Jobs saved to: ${outputFile}`);

  console.log("\nAshby connector test finished successfully.\n");
}

main().catch((error: unknown) => {
  console.error("\nAshby connector test failed:");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
