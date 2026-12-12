import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  getUnsafeFeedReduction,
  type FeedReductionPolicy,
} from "../utils/feedGuard.js";

const policy: FeedReductionPolicy = {
  minimumPreviousJobs: 20,
  minimumAbsoluteDrop: 10,
  maxDropRatio: 0.5,
};

describe("feed reduction guard", () => {
  it("allows empty and small previous datasets", () => {
    assert.equal(getUnsafeFeedReduction(0, 0, policy), null);
    assert.equal(getUnsafeFeedReduction(19, 0, policy), null);
  });

  it("allows growth and unchanged feeds", () => {
    assert.equal(getUnsafeFeedReduction(100, 100, policy), null);
    assert.equal(getUnsafeFeedReduction(100, 140, policy), null);
  });

  it("allows reductions below the absolute threshold", () => {
    assert.equal(getUnsafeFeedReduction(100, 91, policy), null);
  });

  it("allows exactly 50% reduction because policy uses a strict ratio", () => {
    assert.equal(getUnsafeFeedReduction(100, 50, policy), null);
  });

  it("blocks material reductions above the ratio", () => {
    const unsafe = getUnsafeFeedReduction(100, 49, policy);

    assert.ok(unsafe);
    assert.equal(unsafe.reduction, 51);
    assert.equal(unsafe.reductionRatio, 0.51);
  });

  it("blocks a fully emptied previously populated feed", () => {
    const unsafe = getUnsafeFeedReduction(100, 0, policy);

    assert.ok(unsafe);
    assert.equal(unsafe.reductionRatio, 1);
  });
});
