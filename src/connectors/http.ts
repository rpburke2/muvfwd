
/**
 * Shared HTTP client for job-source connectors.
 *
 * External job-source responses are untrusted. The client therefore:
 * - follows no redirects (prevents unexpected host changes),
 * - retries transient network errors and retryable HTTP statuses,
 * - requires a JSON content type,
 * - caps the response size before parsing,
 * - never includes response bodies in error messages.
 */

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_ATTEMPTS = 3;
const BASE_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 5_000;

const RETRYABLE_STATUS_CODES = new Set([
  408, 425, 429, 500, 502, 503, 504,
]);

export type FetchLike = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

export interface FetchJsonOptions {
  label: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxAttempts?: number;
  fetchImpl?: FetchLike;
  sleep?: (milliseconds: number) => Promise<void>;
}

class ResponseValidationError extends Error {}

function defaultFetch(input: string, init: RequestInit): Promise<Response> {
  return fetch(input, init);
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function isJsonContentType(value: string | null): boolean {
  if (!value) return false;

  const mediaType = value.split(";")[0]?.trim().toLowerCase() ?? "";

  return (
    mediaType === "application/json" ||
    mediaType.endsWith("+json")
  );
}

function getRetryAfterMilliseconds(
  response: Response,
): number | null {
  const header = response.headers.get("retry-after");

  if (!header) return null;

  const seconds = Number(header.trim());

  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
  }

  const retryAt = Date.parse(header);

  if (Number.isFinite(retryAt)) {
    const delay = retryAt - Date.now();

    return Math.min(Math.max(delay, 0), MAX_RETRY_DELAY_MS);
  }

  return null;
}

function getRetryDelayMilliseconds(
  attempt: number,
  retryAfterMs: number | null,
): number {
  if (retryAfterMs !== null) return retryAfterMs;

  const delay =
    BASE_RETRY_DELAY_MS * 2 ** Math.max(attempt - 1, 0);

  return Math.min(delay, MAX_RETRY_DELAY_MS);
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError") return "request timed out";
    if (error.name === "AbortError") return "request was aborted";

    return error.message || "request failed";
  }

  return String(error);
}

async function cancelBody(response: Response): Promise<void> {
  if (!response.body) return;

  try {
    await response.body.cancel();
  } catch {
    // Cancelling a body is best-effort resource cleanup.
  }
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
  label: string,
): Promise<string> {
  const declaredLength = response.headers.get("content-length");

  if (declaredLength !== null) {
    const declaredBytes = Number(declaredLength);

    if (
      Number.isFinite(declaredBytes) &&
      declaredBytes > maxBytes
    ) {
      await cancelBody(response);

      throw new ResponseValidationError(
        `${label} response exceeded the ${maxBytes}-byte limit.`,
      );
    }
  }

  if (!response.body) {
    const text = await response.text();

    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new ResponseValidationError(
        `${label} response exceeded the ${maxBytes}-byte limit.`,
      );
    }

    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);

        throw new ResponseValidationError(
          `${label} response exceeded the ${maxBytes}-byte limit.`,
        );
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(body);
}

export async function fetchJson(
  url: string,
  options: FetchJsonOptions,
): Promise<unknown> {
  const {
    label,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    fetchImpl = defaultFetch,
    sleep = defaultSleep,
  } = options;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("fetchJson requires a positive timeout.");
  }

  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error("fetchJson requires a positive response size limit.");
  }

  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error(
      "fetchJson requires a positive integer attempt count.",
    );
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response: Response;

    try {
      response = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
        headers: {
          Accept: "application/json",
        },
      });
    } catch (error: unknown) {
      if (attempt >= maxAttempts) {
        throw new Error(
          `${label} request failed: ${describeError(error)}.`,
        );
      }

      await sleep(getRetryDelayMilliseconds(attempt, null));
      continue;
    }

    if (!response.ok) {
      const retryable = RETRYABLE_STATUS_CODES.has(response.status);

      if (retryable && attempt < maxAttempts) {
        const retryAfterMs = getRetryAfterMilliseconds(response);

        await cancelBody(response);
        await sleep(
          getRetryDelayMilliseconds(attempt, retryAfterMs),
        );
        continue;
      }

      await cancelBody(response);

      throw new Error(
        `${label} request failed: ` +
        `${response.status} ${response.statusText}`.trim(),
      );
    }

    if (!isJsonContentType(response.headers.get("content-type"))) {
      await cancelBody(response);

      throw new Error(
        `${label} returned an unexpected content type.`,
      );
    }

    let text: string;

    try {
      text = await readBodyWithLimit(response, maxBytes, label);
    } catch (error: unknown) {
      if (error instanceof ResponseValidationError) {
        throw new Error(error.message);
      }

      if (attempt >= maxAttempts) {
        throw new Error(
          `${label} response could not be read: ${describeError(error)}.`,
        );
      }

      await sleep(getRetryDelayMilliseconds(attempt, null));
      continue;
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${label} returned invalid JSON.`);
    }
  }

  throw new Error(`${label} request failed.`);
}
