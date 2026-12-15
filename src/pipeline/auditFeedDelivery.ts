/**
 * Read-only audit of the published feed's delivery size.
 *
 *     npm run audit:feed
 *     npm run audit:feed -- --json
 *
 * Reads `public/jobs.json` and prints measurements plus clearly labeled
 * projections at 6,000, 8,500, and 10,000 jobs. It never writes any file and
 * never changes the public feed, lifecycle state, or collection artifacts.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  buildFeedDeliveryAudit,
  formatBytes,
} from "./feedDeliveryAudit.js";

const FEED_FILE = resolve("public", "jobs.json");
const FEED_SOURCE = "public/jobs.json";

async function main(): Promise<void> {
  const raw = await readFile(FEED_FILE, "utf-8");

  let jobs: unknown;

  try {
    jobs = JSON.parse(raw);
  } catch {
    throw new Error(`The public feed contains invalid JSON: ${FEED_FILE}`);
  }

  if (!Array.isArray(jobs)) {
    throw new Error(`The public feed is not a JSON array: ${FEED_FILE}`);
  }

  const audit = buildFeedDeliveryAudit(FEED_SOURCE, raw, jobs.length);

  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(audit, null, 2));
    return;
  }

  console.log("\nMuvFwd feed-delivery audit (read-only)\n");
  console.log(`Source file: ${audit.sourceFile}`);
  console.log(`Job count: ${audit.measurement.jobCount}`);
  console.log("\nMeasured baseline (not a projection):");
  console.log(
    `  Raw:    ${audit.measurement.rawBytes} bytes ` +
    `(${formatBytes(audit.measurement.rawBytes)})`,
  );
  console.log(
    `  Gzip:   ${audit.measurement.gzipBytes} bytes ` +
    `(${formatBytes(audit.measurement.gzipBytes)})`,
  );
  console.log(
    `  Brotli: ${audit.measurement.brotliBytes} bytes ` +
    `(${formatBytes(audit.measurement.brotliBytes)})`,
  );
  console.log(
    `  Average per job: ${audit.measurement.bytesPerJob} raw, ` +
    `${audit.measurement.gzipBytesPerJob} gzip, ` +
    `${audit.measurement.brotliBytesPerJob} Brotli bytes`,
  );

  console.log("\nProjections (not measurements):");
  console.log(
    `${"jobs".padStart(7)}${"raw".padStart(14)}` +
    `${"gzip".padStart(14)}${"brotli".padStart(14)}`,
  );

  for (const projection of audit.projections) {
    console.log(
      `${String(projection.jobs).padStart(7)}` +
      `${formatBytes(projection.rawBytes).padStart(14)}` +
      `${formatBytes(projection.gzipBytes).padStart(14)}` +
      `${formatBytes(projection.brotliBytes).padStart(14)}`,
    );
  }

  console.log(`\nAssumption: ${audit.projections[0]?.assumption ?? "n/a"}.`);
  console.log(
    "Units: decimal KB/MB/GB (1 KB = 1,000 bytes); JSON output contains exact bytes.",
  );
  console.log("No files were written.\n");
}

main().catch((error: unknown) => {
  console.error("\nMuvFwd feed-delivery audit failed:");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
