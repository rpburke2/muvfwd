
import { readFile } from "node:fs/promises";
import { checkJobQuality } from "./utils/jobQuality.js";

const files = [
  "output/greenhouse-gitlab.json",
  "output/lever-palantir.json",
  "output/ashby-ramp.json",
];

async function main(): Promise<void> {
  let totalAccepted = 0;
  let totalRejected = 0;
  let totalDuplicates = 0;
  let totalWarnings = 0;

  for (const file of files) {
    const raw = await readFile(file, "utf-8");
    const data: unknown = JSON.parse(raw);

    if (!Array.isArray(data)) {
      throw new Error(`${file} does not contain a JSON array.`);
    }

    const report = checkJobQuality(data);

    totalAccepted += report.accepted.length;
    totalRejected += report.rejected.length;
    totalDuplicates += report.duplicates.length;
    totalWarnings += report.warnings.length;

    console.log(`\n${file}`);
    console.log(`  Retrieved:  ${data.length}`);
    console.log(`  Accepted:   ${report.accepted.length}`);
    console.log(`  Rejected:   ${report.rejected.length}`);
    console.log(`  Duplicates: ${report.duplicates.length}`);
    console.log(`  Warnings:   ${report.warnings.length}`);

    if (report.rejected.length > 0) {
      console.log("  First rejection:", report.rejected[0]);
    }

    if (report.warnings.length > 0) {
      console.log("  First warning:", report.warnings[0]);
    }
  }

  console.log("\n--- COMBINED QUALITY TOTALS ---");
  console.log(`Accepted:   ${totalAccepted}`);
  console.log(`Rejected:   ${totalRejected}`);
  console.log(`Duplicates: ${totalDuplicates}`);
  console.log(`Warnings:   ${totalWarnings}`);
}

main().catch((error: unknown) => {
  console.error("Quality test failed:", error);
  process.exitCode = 1;
});
