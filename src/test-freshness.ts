
import { getJobFreshness } from "./utils/jobFreshness.js";

const referenceDate = new Date("2026-12-08T12:00:00Z");

const testCases = [
  { days: 0, expected: "fresh" },
  { days: 30, expected: "fresh" },
  { days: 31, expected: "recent" },
  { days: 60, expected: "recent" },
  { days: 61, expected: "older" },
  { days: 90, expected: "older" },
  { days: 91, expected: "aged" },
  { days: 180, expected: "aged" },
  { days: 181, expected: "very-old" },
];

console.log("\nMuvFwd freshness boundary tests\n");

let passed = 0;

for (const test of testCases) {
  const postedDate = new Date(
    referenceDate.getTime() - test.days * 24 * 60 * 60 * 1000
  );

  const result = getJobFreshness(
    postedDate.toISOString(),
    referenceDate
  );

  const success = result.status === test.expected;

  console.log(
    `${success ? "PASS" : "FAIL"} | ${test.days} days | ${result.status} | expected ${test.expected}`
  );

  if (success) passed++;
}

const unknownTests = [
  { label: "Missing date", date: undefined },
  { label: "Invalid date", date: "not-a-date" },
  { label: "Future date", date: "2027-01-01T00:00:00Z" },
];

for (const test of unknownTests) {
  const result = getJobFreshness(test.date, referenceDate);
  const success = result.status === "unknown";

  console.log(
    `${success ? "PASS" : "FAIL"} | ${test.label} | ${result.status}`
  );

  if (success) passed++;
}

console.log(`\n${passed}/12 tests passed.\n`);

if (passed !== 12) {
  process.exitCode = 1;
}
