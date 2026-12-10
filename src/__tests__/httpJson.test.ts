import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  fetchJson,
  type FetchLike,
} from "../connectors/http.js";

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function noSleep(): Promise<void> {
  return Promise.resolve();
}

describe("fetchJson", () => {
  it("returns parsed JSON and requests a strict, non-redirecting fetch", async () => {
    let capturedInit: RequestInit | undefined;

    const fetchImpl: FetchLike = async (_url, init) => {
      capturedInit = init;
      return jsonResponse({ ok: true });
    };

    const result = await fetchJson("https://example.com/jobs", {
      label: "Test board",
      fetchImpl,
      sleep: noSleep,
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(capturedInit?.redirect, "error");

    const headers = capturedInit?.headers as
      | Record<string, string>
      | undefined;

    assert.equal(headers?.Accept, "application/json");
  });

  it("retries a transient 503 and then succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];

    const fetchImpl: FetchLike = async () => {
      calls += 1;

      if (calls === 1) {
        return new Response("busy", {
          status: 503,
          statusText: "Service Unavailable",
        });
      }

      return jsonResponse({ ok: true });
    };

    const result = await fetchJson("https://example.com/jobs", {
      label: "Test board",
      fetchImpl,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(calls, 2);
    assert.deepEqual(delays, [500]);
  });

  it("honors Retry-After on a 429 response", async () => {
    let calls = 0;
    const delays: number[] = [];

    const fetchImpl: FetchLike = async () => {
      calls += 1;

      if (calls === 1) {
        return new Response("slow down", {
          status: 429,
          statusText: "Too Many Requests",
          headers: {
            "retry-after": "2",
          },
        });
      }

      return jsonResponse({ ok: true });
    };

    await fetchJson("https://example.com/jobs", {
      label: "Test board",
      fetchImpl,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
    });

    assert.equal(calls, 2);
    assert.deepEqual(delays, [2000]);
  });

  it("gives up after the configured number of attempts", async () => {
    let calls = 0;
    const delays: number[] = [];

    const fetchImpl: FetchLike = async () => {
      calls += 1;

      return new Response("nope", {
        status: 500,
        statusText: "Internal Server Error",
      });
    };

    await assert.rejects(
      fetchJson("https://example.com/jobs", {
        label: "Test board",
        maxAttempts: 2,
        fetchImpl,
        sleep: async (milliseconds) => {
          delays.push(milliseconds);
        },
      }),
      /Test board request failed: 500 Internal Server Error/,
    );

    assert.equal(calls, 2);
    assert.deepEqual(delays, [500]);
  });

  it("does not retry a non-retryable status", async () => {
    let calls = 0;

    const fetchImpl: FetchLike = async () => {
      calls += 1;

      return new Response("missing", {
        status: 404,
        statusText: "Not Found",
      });
    };

    await assert.rejects(
      fetchJson("https://example.com/jobs", {
        label: "Test board",
        fetchImpl,
        sleep: noSleep,
      }),
      /404 Not Found/,
    );

    assert.equal(calls, 1);
  });

  it("rejects a non-JSON content type without retrying", async () => {
    let calls = 0;

    const fetchImpl: FetchLike = async () => {
      calls += 1;

      return new Response("<html>error</html>", {
        status: 200,
        headers: {
          "content-type": "text/html",
        },
      });
    };

    await assert.rejects(
      fetchJson("https://example.com/jobs", {
        label: "Test board",
        fetchImpl,
        sleep: noSleep,
      }),
      /Test board returned an unexpected content type/,
    );

    assert.equal(calls, 1);
  });

  it("rejects a declared response that exceeds the size limit", async () => {
    const fetchImpl: FetchLike = async () => {
      return new Response("{}", {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": "1000",
        },
      });
    };

    await assert.rejects(
      fetchJson("https://example.com/jobs", {
        label: "Test board",
        maxBytes: 10,
        fetchImpl,
        sleep: noSleep,
      }),
      /exceeded the 10-byte limit/,
    );
  });

  it("rejects a streamed response that exceeds the size limit", async () => {
    const fetchImpl: FetchLike = async () => {
      return new Response("x".repeat(100), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      });
    };

    await assert.rejects(
      fetchJson("https://example.com/jobs", {
        label: "Test board",
        maxBytes: 10,
        fetchImpl,
        sleep: noSleep,
      }),
      /exceeded the 10-byte limit/,
    );
  });

  it("retries a network error and then succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];

    const fetchImpl: FetchLike = async () => {
      calls += 1;

      if (calls === 1) {
        throw new TypeError("fetch failed");
      }

      return jsonResponse({ ok: true });
    };

    const result = await fetchJson("https://example.com/jobs", {
      label: "Test board",
      fetchImpl,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(calls, 2);
    assert.deepEqual(delays, [500]);
  });

  it("rejects invalid JSON without retrying", async () => {
    let calls = 0;

    const fetchImpl: FetchLike = async () => {
      calls += 1;

      return new Response("not json", {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      });
    };

    await assert.rejects(
      fetchJson("https://example.com/jobs", {
        label: "Test board",
        fetchImpl,
        sleep: noSleep,
      }),
      /Test board returned invalid JSON/,
    );

    assert.equal(calls, 1);
  });
});
