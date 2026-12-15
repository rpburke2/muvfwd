
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { SourceConfig } from "../pipeline/sourceConfig.js";
import {
  SOURCES,
  createSourceConfig,
  validateSourceRegistry,
} from "../pipeline/sourceConfig.js";

function makeConfig(
  overrides: Partial<SourceConfig> = {},
): SourceConfig {
  return {
    id: "greenhouse:test",
    name: "Test Company",
    source: "greenhouse",
    boardToken: "test",
    outputFile: "greenhouse-test.json",
    fetchJobs: async () => [],
    ...overrides,
  };
}

const EXPECTED_BOARD_IDS = [
  "greenhouse:gitlab",
  "greenhouse:oscar",
  "greenhouse:affirm",
  "greenhouse:reddit",
  "greenhouse:robinhood",
  "lever:palantir",
  "ashby:ramp",
  "ashby:notion",
  "ashby:sierra",
  "ashby:supabase",
];

describe("source registry", () => {
  it("accepts the configured boards and covers the expected employers", () => {
    assert.deepEqual(validateSourceRegistry(SOURCES), []);

    const boardIds = SOURCES.map((config) => config.id);

    assert.equal(new Set(boardIds).size, boardIds.length);
    assert.deepEqual(
      [...boardIds].sort(),
      [...EXPECTED_BOARD_IDS].sort(),
    );
  });

  it("derives identity and output path from one board definition", () => {
    const config = createSourceConfig({
      name: "Test Company",
      source: "ashby",
      boardToken: "test",
    });

    assert.equal(config.id, "ashby:test");
    assert.equal(config.outputFile, "ashby-test.json");
    assert.equal(config.source, "ashby");
    assert.equal(config.boardToken, "test");
  });

  it("binds every configured fetcher to its declared board token", async () => {
    const originalFetch = globalThis.fetch;
    const requested: string[] = [];

    globalThis.fetch = (async (input) => {
      const url =
        input instanceof Request
          ? input.url
          : String(input);

      requested.push(url);

      const body = url.includes("api.lever.co")
        ? "[]"
        : JSON.stringify({ jobs: [] });

      return new Response(body, {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      });
    }) as typeof fetch;

    try {
      for (const config of SOURCES) {
        requested.length = 0;

        const jobs = await config.fetchJobs();

        assert.equal(jobs.length, 0);
        assert.equal(requested.length, 1);

        const requestUrl = requested[0] ?? "";
        const decodedUrl = decodeURIComponent(requestUrl);

        assert.ok(
          decodedUrl.includes(`/${config.boardToken}`),
          `${config.id} requested ${decodedUrl}`,
        );

        if (config.source === "greenhouse") {
          assert.ok(decodedUrl.includes("boards-api.greenhouse.io"));
        }

        if (config.source === "lever") {
          assert.ok(decodedUrl.includes("api.lever.co"));
        }

        if (config.source === "ashby") {
          assert.ok(decodedUrl.includes("api.ashbyhq.com"));
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects duplicate board IDs and output files", () => {
    const duplicate = makeConfig();
    const errors = validateSourceRegistry([duplicate, duplicate]);

    assert.ok(errors.some((error) => error.includes("duplicate board ID")));
    assert.ok(errors.some((error) => error.includes("duplicate output file")));
  });

  it("treats board IDs and output files case-insensitively for duplicates", () => {
    const errors = validateSourceRegistry([
      makeConfig({
        id: "greenhouse:foo",
        boardToken: "foo",
        outputFile: "greenhouse-foo.json",
      }),
      makeConfig({
        id: "greenhouse:FOO",
        boardToken: "FOO",
        outputFile: "greenhouse-FOO.json",
      }),
    ]);

    assert.ok(errors.some((error) => error.includes("duplicate board ID")));
    assert.ok(errors.some((error) => error.includes("duplicate output file")));
  });

  it("rejects board IDs that do not match the source and board token", () => {
    const errors = validateSourceRegistry([
      makeConfig({
        id: "greenhouse:different",
        boardToken: "test",
      }),
    ]);

    assert.ok(
      errors.some((error) => error.includes("board ID must match")),
    );
  });

  it("rejects unsupported sources and unsafe configuration values", () => {
    const errors = validateSourceRegistry([
      makeConfig({
        id: "workable:test",
        source: "workable",
      }),
      makeConfig({
        id: "greenhouse:bad token",
        boardToken: "bad token",
        outputFile: "../greenhouse-test.json",
      }),
    ]);

    assert.ok(
      errors.some((error) => error.includes("has no connector")),
    );
    assert.ok(
      errors.some((error) => error.includes("board token is invalid")),
    );
    assert.ok(
      errors.some((error) => error.includes("output file name is invalid")),
    );
  });

  it("rejects uppercase board tokens and output file names", () => {
    const errors = validateSourceRegistry([
      makeConfig({
        id: "greenhouse:Test",
        boardToken: "Test",
        outputFile: "greenhouse-Test.json",
      }),
    ]);

    assert.ok(
      errors.some((error) => error.includes("board token is invalid")),
    );
    assert.ok(
      errors.some((error) => error.includes("output file name is invalid")),
    );
  });

  it("rejects missing identity fields and non-function fetchers", () => {
    const errors = validateSourceRegistry([
      makeConfig({
        id: "",
        name: "",
        fetchJobs: undefined as unknown as SourceConfig["fetchJobs"],
      }),
    ]);

    assert.ok(errors.some((error) => error.includes("board ID is required")));
    assert.ok(errors.some((error) => error.includes("company name is required")));
    assert.ok(
      errors.some((error) => error.includes("fetchJobs must be a function")),
    );
  });

  it("rejects output files that do not follow the naming convention", () => {
    const errors = validateSourceRegistry([
      makeConfig({
        outputFile: "greenhouse-wrong.json",
      }),
    ]);

    assert.ok(
      errors.some(
        (error) => error.includes("output file must match"),
      ),
    );
  });

  it("rejects invalid source metadata values", () => {
    const errors = validateSourceRegistry([
      makeConfig({
        origin: "other" as SourceConfig["origin"],
        coverage: "unknown" as SourceConfig["coverage"],
        boardKind: "other" as SourceConfig["boardKind"],
        artifactStatus: "ok" as SourceConfig["artifactStatus"],
      }),
      makeConfig({
        id: "ashby:test",
        source: "ashby",
        boardToken: "test",
        outputFile: "ashby-test.json",
        origin: "native",
        artifactStatus: "success",
      }),
    ]);

    assert.ok(errors.some((error) => error.includes("origin \"other\" is invalid")));
    assert.ok(errors.some((error) => error.includes("coverage \"unknown\" is invalid")));
    assert.ok(errors.some((error) => error.includes("boardKind \"other\" is invalid")));
    assert.ok(errors.some((error) => error.includes("artifactStatus \"ok\" is invalid")));
    assert.ok(
      errors.some((error) => error.includes("artifact fields are only valid")),
    );
  });

  it("classifies every native connector board as a direct board", () => {
    for (const config of SOURCES) {
      assert.equal(config.boardKind, "direct");
    }
  });
});
