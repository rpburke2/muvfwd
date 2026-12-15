/**
 * CLI wrapper: evaluate a Python shadow collection artifact.
 *
 * The artifact is validated with the same schema and freshness rules as
 * production ingestion. The report is written to `output/`; lifecycle state,
 * the combined dataset, and `public/jobs.json` are never touched.
 *
 *   npm run discovery:evaluate
 *   npm run discovery:evaluate -- output/shadow-artifact.json
 */
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { Job } from "../types/job.js";

import {
  mapArtifactJob,
  parseCollectionArtifact,
} from "./collectionArtifact.js";
import type { ArtifactJob } from "./collectionArtifact.js";
import {
  assertSafeReportPath,
  buildShadowEvaluation,
  type ShadowBoardInput,
} from "./shadowEvaluation.js";

const OUTPUT_DIRECTORY = resolve("output");
const SHADOW_ARTIFACT = resolve(
  process.env.MUVFWD_SHADOW_ARTIFACT ??
    resolve(OUTPUT_DIRECTORY, "shadow-artifact.json"),
);
const FEED_FILE = resolve(
  process.env.MUVFWD_FEED_PATH ?? resolve("public", "jobs.json"),
);
const OUTPUT_FILE = resolve(
  process.env.MUVFWD_SHADOW_EVALUATION ??
    resolve(OUTPUT_DIRECTORY, "shadow-evaluation.json"),
);

const MAX_AGE_HOURS = (() => {
  const configured = Number(
    process.env.MUVFWD_SHADOW_MAX_AGE_HOURS ?? "48",
  );
  return Number.isFinite(configured) && configured > 0 ? configured : 48;
})();

async function readJson(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, "utf-8"));
}

async function writeJsonAtomically(
  filePath: string,
  payload: unknown,
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.tmp`;

  try {
    await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, "utf-8");
    await rename(temporary, filePath);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

async function main(): Promise<void> {
  const artifactPath = process.argv[2]
    ? resolve(process.argv[2])
    : SHADOW_ARTIFACT;

  const artifact = parseCollectionArtifact(await readJson(artifactPath), {
    maxAgeMs: MAX_AGE_HOURS * 60 * 60 * 1000,
  });

  const jobsByBoard = new Map<string, Job[]>();
  for (const job of artifact.jobs) {
    const mapped = mapArtifactJob(job as ArtifactJob, artifact.generatedAt);
    const boardId = mapped.sourceBoardId ?? `${mapped.source}:unknown`;
    const existing = jobsByBoard.get(boardId) ?? [];
    existing.push(mapped);
    jobsByBoard.set(boardId, existing);
  }

  const feedJobs = await readJson(FEED_FILE);

  const boards: ShadowBoardInput[] = artifact.sourceResults.map((result) => ({
    sourceBoardId: result.sourceBoardId,
    source: result.source,
    name: result.sourceBoardName,
    status: result.status,
    fullCoverage: result.fullCoverage,
    errors: result.errors,
    warnings: result.warnings,
    jobs: jobsByBoard.get(result.sourceBoardId) ?? [],
  }));

  const evaluation = buildShadowEvaluation({
    boards,
    feedJobs: Array.isArray(feedJobs) ? (feedJobs as Job[]) : [],
    shadowArtifact: artifactPath,
    feedArtifact: FEED_FILE,
  });

  const outputPath = assertSafeReportPath(OUTPUT_FILE, [
    resolve("public"),
    resolve("state"),
    artifactPath,
    FEED_FILE,
  ]);

  await writeJsonAtomically(outputPath, evaluation);

  console.log(
    `Evaluated ${evaluation.totals.boards} shadow board(s), ` +
    `${evaluation.totals.jobs} job(s): ` +
    `${evaluation.totals.relevant} relevant, ` +
    `${evaluation.totals.review} review, ` +
    `${evaluation.totals.excluded} excluded.`,
  );
  console.log(
    `Verdicts: ${evaluation.totals.ready} ready-for-review, ` +
    `${evaluation.totals.needsReview} needs-review, ` +
    `${evaluation.totals.blocked} blocked.`,
  );
  console.log(`Evaluation: ${OUTPUT_FILE}`);
}

await main();
