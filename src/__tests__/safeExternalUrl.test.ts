import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { getSafeExternalUrl } from "../utils/safeExternalUrl.js";

describe("getSafeExternalUrl", () => {
  it("returns a normalized HTTPS URL", () => {
    assert.equal(
      getSafeExternalUrl("https://job-boards.greenhouse.io/gitlab/jobs/1"),
      "https://job-boards.greenhouse.io/gitlab/jobs/1",
    );
  });

  it("allows HTTP URLs and trims surrounding whitespace", () => {
    assert.equal(
      getSafeExternalUrl("  http://example.com/jobs/1  "),
      "http://example.com/jobs/1",
    );
  });

  it("normalizes scheme and host casing for storage", () => {
    assert.equal(
      getSafeExternalUrl("  HTTPS://Example.COM/Jobs/1  "),
      "https://example.com/Jobs/1",
    );
  });

  it("rejects non-string and empty values", () => {
    for (const value of [null, undefined, 42, {}, [], "", "   "]) {
      assert.equal(getSafeExternalUrl(value), null);
    }
  });

  it("rejects dangerous non-HTTP schemes", () => {
    const unsafeValues = [
      "javascript:alert(document.cookie)",
      "JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///C:/Windows/System32/",
      "ftp://example.com/jobs/1",
      "blob:https://example.com/1234",
    ];

    for (const value of unsafeValues) {
      assert.equal(getSafeExternalUrl(value), null, value);
    }
  });

  it("rejects relative, protocol-relative, and malformed URLs", () => {
    const unsafeValues = [
      "/jobs/1",
      "//example.com/jobs/1",
      "example.com/jobs/1",
      "https://",
      "not a url",
    ];

    for (const value of unsafeValues) {
      assert.equal(getSafeExternalUrl(value), null, value);
    }
  });

  it("rejects URLs containing embedded credentials", () => {
    assert.equal(
      getSafeExternalUrl("https://user:password@example.com/jobs/1"),
      null,
    );
    assert.equal(
      getSafeExternalUrl("https://user@example.com/jobs/1"),
      null,
    );
  });
});
