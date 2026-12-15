import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { brotliCompressSync, gzipSync } from "node:zlib";

import {
  buildFeedDeliveryAudit,
  FEED_PROJECTION_TARGETS,
  formatBytes,
  measureFeedDelivery,
  projectFeedDelivery,
  PROJECTION_ASSUMPTION,
} from "../pipeline/feedDeliveryAudit.js";

const SAMPLE_SERIALIZED = JSON.stringify(
  Array.from({ length: 20 }, (_, index) => ({
    id: `greenhouse-${index}`,
    title: `Senior Software Engineer ${index}`,
    company: "Acme",
    description: "Build reliable systems with TypeScript and Node.js.",
  })),
  null,
  2,
);

describe("feed delivery audit", () => {
  it("measures raw, gzip, and Brotli payload sizes", () => {
    const first = measureFeedDelivery(SAMPLE_SERIALIZED, 20);
    const second = measureFeedDelivery(SAMPLE_SERIALIZED, 20);
    const payload = Buffer.from(SAMPLE_SERIALIZED, "utf8");

    assert.deepEqual(first, second, "measurement must be reproducible");
    assert.equal(first.jobCount, 20);
    assert.equal(first.rawBytes, payload.byteLength);
    assert.equal(first.gzipBytes, gzipSync(payload).byteLength);
    assert.equal(
      first.brotliBytes,
      brotliCompressSync(payload).byteLength,
    );
    assert.ok(first.gzipBytes > 0);
    assert.ok(first.brotliBytes > 0);
    assert.ok(first.gzipBytes < first.rawBytes);
    assert.equal(
      first.bytesPerJob,
      Math.round((first.rawBytes / 20) * 100) / 100,
    );
    assert.equal(
      first.brotliBytesPerJob,
      Math.round((first.brotliBytes / 20) * 100) / 100,
    );
  });

  it("reports labeled projections at 6,000, 8,500, and 10,000 jobs", () => {
    assert.deepEqual([...FEED_PROJECTION_TARGETS], [6_000, 8_500, 10_000]);

    const measurement = measureFeedDelivery(SAMPLE_SERIALIZED, 20);
    const projections = projectFeedDelivery(measurement);

    assert.deepEqual(
      projections.map((projection) => projection.jobs),
      [6_000, 8_500, 10_000],
    );

    for (const projection of projections) {
      assert.equal(projection.label, "projection");
      assert.equal(projection.assumption, PROJECTION_ASSUMPTION);
      assert.match(projection.assumption, /assumes/i);
      assert.equal(
        projection.rawBytes,
        Math.round(measurement.bytesPerJob * projection.jobs),
      );
      assert.equal(
        projection.gzipBytes,
        Math.round(measurement.gzipBytesPerJob * projection.jobs),
      );
      assert.equal(
        projection.brotliBytes,
        Math.round(measurement.brotliBytesPerJob * projection.jobs),
      );
    }

    assert.ok(
      projections[0]!.rawBytes <
        projections[1]!.rawBytes &&
      projections[1]!.rawBytes <
        projections[2]!.rawBytes,
    );
  });

  it("labels the measured baseline separately from projections", () => {
    const audit = buildFeedDeliveryAudit(
      "public/jobs.json",
      SAMPLE_SERIALIZED,
      20,
    );

    assert.equal(audit.sourceFile, "public/jobs.json");
    assert.equal(audit.basis, "measured");
    assert.equal(audit.measurement.jobCount, 20);
    assert.ok(audit.measurement.rawBytes > 0);
    assert.ok(audit.measurement.gzipBytes > 0);
    assert.ok(audit.measurement.brotliBytes > 0);
    assert.equal(audit.projections.length, 3);
    assert.ok(audit.projections.every((item) => item.label === "projection"));

    const json = JSON.parse(JSON.stringify(audit)) as Record<string, unknown>;
    assert.equal(json.sourceFile, "public/jobs.json");
    assert.equal(json.basis, "measured");
    assert.ok(
      "rawBytes" in (json.measurement as Record<string, unknown>) &&
      "gzipBytes" in (json.measurement as Record<string, unknown>) &&
      "brotliBytes" in (json.measurement as Record<string, unknown>),
    );
  });

  it("rejects invalid job counts and projection targets", () => {
    assert.throws(() => measureFeedDelivery(SAMPLE_SERIALIZED, -1));
    assert.throws(() => measureFeedDelivery(SAMPLE_SERIALIZED, 1.5));

    const measurement = measureFeedDelivery(SAMPLE_SERIALIZED, 20);
    assert.throws(() => projectFeedDelivery(measurement, [-1]));
  });

  it("formats decimal byte units instead of mislabeled binary units", () => {
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(1_000), "1.0 KB");
    assert.equal(formatBytes(1_500), "1.5 KB");
    assert.equal(formatBytes(1_000_000), "1.0 MB");
    assert.equal(formatBytes(1_024), "1.0 KB");
  });
});
