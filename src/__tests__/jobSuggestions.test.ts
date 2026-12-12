import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildSuggestionIndex,
  getJobSuggestions,
  getSuggestionKeyAction,
} from "../utils/jobSuggestions.js";

const jobs = [
  {
    title: "Senior Python Engineer",
    company: "Remote Labs",
    location: "Remote",
    locations: ["United States"],
    tags: ["Python", "AWS"],
  },
  {
    title: "Platform Engineer",
    company: "Acme",
    location: "New York, NY",
    locations: ["New York, NY", "Remote"],
    tags: ["Python", "Kubernetes"],
  },
];

describe("search suggestions", () => {
  it("indexes titles, companies, skills, and locations from actual listings", () => {
    const index = buildSuggestionIndex(jobs);

    const valuesFor = (kind: string) =>
      index
        .filter((suggestion) => suggestion.kind === kind)
        .map((suggestion) => suggestion.value)
        .sort();

    assert.deepEqual(valuesFor("title"), [
      "Platform Engineer",
      "Senior Python Engineer",
    ]);
    assert.deepEqual(valuesFor("company"), ["Acme", "Remote Labs"]);
    assert.deepEqual(valuesFor("skill"), ["AWS", "Kubernetes", "Python"]);
    assert.deepEqual(valuesFor("location"), [
      "New York, NY",
      "Remote",
      "United States",
    ]);
  });

  it("de-duplicates values case-insensitively and counts occurrences", () => {
    const index = buildSuggestionIndex([
      ...jobs,
      {
        title: "Python Developer",
        company: "ACME",
        location: "remote",
        locations: [],
        tags: ["python"],
      },
    ]);

    const python = index.find(
      (suggestion) =>
        suggestion.kind === "skill" && suggestion.value === "Python",
    );
    const acme = index.find(
      (suggestion) =>
        suggestion.kind === "company" && suggestion.value === "Acme",
    );
    const remote = index.find(
      (suggestion) =>
        suggestion.kind === "location" && suggestion.value === "Remote",
    );

    assert.equal(python?.count, 3);
    assert.equal(acme?.count, 2);
    assert.equal(remote?.count, 3);
  });

  it("matches case-insensitively and ranks prefix matches first", () => {
    const index = buildSuggestionIndex(jobs);
    const suggestions = getJobSuggestions(index, "PYT");

    assert.equal(suggestions[0].value, "Python");
    assert.equal(suggestions[0].kind, "skill");
  });

  it("limits results and returns nothing for an empty or unmatched query", () => {
    const index = buildSuggestionIndex(jobs);

    assert.equal(getJobSuggestions(index, "", 8).length, 0);
    assert.equal(getJobSuggestions(index, "zzzz", 8).length, 0);
    assert.ok(getJobSuggestions(index, "e", 2).length <= 2);
  });

  it("never invents suggestions when there are no listings", () => {
    assert.deepEqual(buildSuggestionIndex([]), []);
    assert.deepEqual(getJobSuggestions([], "engineer"), []);
  });

  it("implements ArrowDown/ArrowUp wrapping and Enter selection", () => {
    assert.deepEqual(getSuggestionKeyAction("ArrowDown", -1, 3), {
      type: "move",
      index: 0,
    });
    assert.deepEqual(getSuggestionKeyAction("ArrowDown", 1, 3), {
      type: "move",
      index: 2,
    });
    assert.deepEqual(getSuggestionKeyAction("ArrowDown", 2, 3), {
      type: "move",
      index: 0,
    });
    assert.deepEqual(getSuggestionKeyAction("ArrowUp", -1, 3), {
      type: "move",
      index: 2,
    });
    assert.deepEqual(getSuggestionKeyAction("ArrowUp", 1, 3), {
      type: "move",
      index: 0,
    });
    assert.deepEqual(getSuggestionKeyAction("Enter", 1, 3), {
      type: "select",
      index: 1,
    });
    assert.deepEqual(getSuggestionKeyAction("Enter", -1, 3), {
      type: "submit",
    });
    assert.deepEqual(getSuggestionKeyAction("Enter", 1, 0), {
      type: "submit",
    });
  });

  it("closes on Escape and ignores unrelated keys", () => {
    assert.deepEqual(getSuggestionKeyAction("Escape", 1, 3), {
      type: "close",
    });
    assert.equal(getSuggestionKeyAction("Tab", 1, 3), null);
    assert.equal(getSuggestionKeyAction("ArrowDown", -1, 0), null);
  });
});
