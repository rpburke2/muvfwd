import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PAGE_SIZE,
  clampPage,
  getPageCount,
  getPageSlice,
  getPageTokens,
  getResultRange,
} from "../utils/jobPagination.js";

const jobs = Array.from({ length: 45 }, (_, index) => index + 1);

describe("job pagination", () => {
  it("defaults to 20 items per page", () => {
    assert.equal(DEFAULT_PAGE_SIZE, 20);
    assert.equal(getPageCount(45), 3);
    assert.equal(getPageCount(40), 2);
    assert.equal(getPageCount(41), 3);
  });

  it("returns the correct first, middle, and last page slices", () => {
    assert.deepEqual(
      getPageSlice(jobs, 1),
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
    assert.deepEqual(
      getPageSlice(jobs, 2),
      Array.from({ length: 20 }, (_, index) => index + 21),
    );
    assert.deepEqual(getPageSlice(jobs, 3), [41, 42, 43, 44, 45]);
  });

  it("clamps invalid and out-of-range pages", () => {
    assert.equal(clampPage(0, 45), 1);
    assert.equal(clampPage(-4, 45), 1);
    assert.equal(clampPage(99, 45), 3);
    assert.equal(clampPage(Number.NaN, 45), 1);
    assert.equal(clampPage(2, 0), 1);
  });

  it("reports the inclusive visible result range", () => {
    assert.deepEqual(getResultRange(1, 45), { start: 1, end: 20 });
    assert.deepEqual(getResultRange(2, 45), { start: 21, end: 40 });
    assert.deepEqual(getResultRange(3, 45), { start: 41, end: 45 });
    assert.equal(getResultRange(1, 0), null);
  });

  it("builds numbered navigation with ellipses for large result sets", () => {
    assert.deepEqual(getPageTokens(1, 45), [1, 2, 3]);
    assert.deepEqual(getPageTokens(2, 45), [1, 2, 3]);
    assert.deepEqual(getPageTokens(1, 1000), [1, 2, 3, 4, 5, "ellipsis", 50]);
    assert.deepEqual(
      getPageTokens(25, 1000),
      [1, "ellipsis", 23, 24, 25, 26, 27, "ellipsis", 50],
    );
    assert.deepEqual(
      getPageTokens(50, 1000),
      [1, "ellipsis", 46, 47, 48, 49, 50],
    );
  });
});
