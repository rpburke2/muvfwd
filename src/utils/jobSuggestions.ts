import type { Job } from "../types/job.js";

export type SuggestionKind =
  | "title"
  | "company"
  | "skill"
  | "location";

export interface JobSuggestion {
  value: string;
  kind: SuggestionKind;
  count: number;
  normalized: string;
}

export type SuggestionKeyAction =
  | { type: "move"; index: number }
  | { type: "select"; index: number }
  | { type: "close" }
  | { type: "submit" }
  | null;

const MAX_SUGGESTION_LENGTH = 120;
const KIND_ORDER: Record<SuggestionKind, number> = {
  title: 0,
  company: 1,
  skill: 2,
  location: 3,
};

function cleanSuggestion(value: unknown): string {
  if (typeof value !== "string") return "";

  return value.replace(/\s+/g, " ").trim().slice(0, MAX_SUGGESTION_LENGTH);
}

function normalizedKey(kind: SuggestionKind, value: string): string {
  return `${kind}:${value.toLocaleLowerCase("en-US")}`;
}

/**
 * Build a de-duplicated, counted index from the actual loaded listings only.
 * No popular-search list or external suggestion service is involved.
 */
export function buildSuggestionIndex(
  jobs: readonly Pick<Job, "title" | "company" | "location" | "locations" | "tags">[],
): JobSuggestion[] {
  const byKey = new Map<string, JobSuggestion>();

  const add = (kind: SuggestionKind, rawValue: unknown): void => {
    const value = cleanSuggestion(rawValue);
    if (!value) return;

    const key = normalizedKey(kind, value);
    const existing = byKey.get(key);

    if (existing) {
      existing.count += 1;
      return;
    }

    byKey.set(key, {
      value,
      kind,
      count: 1,
      normalized: value.toLocaleLowerCase("en-US"),
    });
  };

  for (const job of jobs) {
    add("title", job.title);
    add("company", job.company);

    for (const tag of job.tags ?? []) {
      add("skill", tag);
    }

    add("location", job.location);

    for (const location of job.locations ?? []) {
      add("location", location);
    }
  }

  return [...byKey.values()];
}

function startsAtWordBoundary(text: string, query: string): boolean {
  const index = text.indexOf(query);

  if (index <= 0) return index === 0;

  const previous = text[index - 1];

  return previous === " " || previous === "-" || previous === "/" ||
    previous === "(" || previous === "," || previous === "·";
}

/**
 * Return a small, relevance-ranked slice. Prefix matches win, then word-prefix
 * matches, then the most frequently occurring value.
 */
export function getJobSuggestions(
  index: readonly JobSuggestion[],
  query: string,
  limit: number = 8,
): JobSuggestion[] {
  const normalizedQuery = query.trim().toLocaleLowerCase("en-US");

  if (!normalizedQuery || limit <= 0) return [];

  const matches = index.filter((suggestion) =>
    suggestion.normalized.includes(normalizedQuery),
  );

  matches.sort((a, b) => {
    const aStarts = a.normalized.startsWith(normalizedQuery) ? 0 : 1;
    const bStarts = b.normalized.startsWith(normalizedQuery) ? 0 : 1;

    if (aStarts !== bStarts) return aStarts - bStarts;

    const aWord = startsAtWordBoundary(a.normalized, normalizedQuery) ? 0 : 1;
    const bWord = startsAtWordBoundary(b.normalized, normalizedQuery) ? 0 : 1;

    if (aWord !== bWord) return aWord - bWord;

    if (a.count !== b.count) return b.count - a.count;

    if (a.value.length !== b.value.length) {
      return a.value.length - b.value.length;
    }

    const kindDelta = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kindDelta !== 0) return kindDelta;

    return a.value.localeCompare(b.value, "en", { sensitivity: "base" });
  });

  return matches.slice(0, limit);
}

/**
 * Pure keyboard policy for the search combobox. The component only needs to
 * apply the returned action.
 */
export function getSuggestionKeyAction(
  key: string,
  activeIndex: number,
  suggestionCount: number,
): SuggestionKeyAction {
  if (key === "Escape") {
    return { type: "close" };
  }

  if (key === "Enter") {
    return activeIndex >= 0 && activeIndex < suggestionCount
      ? { type: "select", index: activeIndex }
      : { type: "submit" };
  }

  if (key !== "ArrowDown" && key !== "ArrowUp") {
    return null;
  }

  if (suggestionCount <= 0) {
    return null;
  }

  if (key === "ArrowDown") {
    return {
      type: "move",
      index:
        activeIndex < 0 || activeIndex >= suggestionCount - 1
          ? 0
          : activeIndex + 1,
    };
  }

  return {
    type: "move",
    index:
      activeIndex <= 0
        ? suggestionCount - 1
        : activeIndex - 1,
  };
}
