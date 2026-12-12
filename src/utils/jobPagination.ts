export const DEFAULT_PAGE_SIZE = 20;

export type PageToken = number | "ellipsis";

export function getPageCount(
  totalItems: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): number {
  if (
    !Number.isFinite(totalItems) ||
    !Number.isFinite(pageSize) ||
    totalItems <= 0 ||
    pageSize <= 0
  ) {
    return 1;
  }

  return Math.max(1, Math.ceil(totalItems / pageSize));
}

export function clampPage(
  page: number,
  totalItems: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): number {
  const pageCount = getPageCount(totalItems, pageSize);

  if (!Number.isInteger(page)) return 1;

  return Math.min(Math.max(page, 1), pageCount);
}

export function getPageSlice<T>(
  items: readonly T[],
  page: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): T[] {
  const safePage = clampPage(page, items.length, pageSize);
  const start = (safePage - 1) * pageSize;

  return items.slice(start, start + pageSize);
}

export function getResultRange(
  page: number,
  totalItems: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): { start: number; end: number } | null {
  if (totalItems <= 0) return null;

  const safePage = clampPage(page, totalItems, pageSize);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, totalItems);

  return { start, end };
}

/**
 * Produce compact numbered navigation, for example:
 * 1 … 4 5 6 … 20
 */
export function getPageTokens(
  currentPage: number,
  totalItems: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): PageToken[] {
  const pageCount = getPageCount(totalItems, pageSize);
  const current = clampPage(currentPage, totalItems, pageSize);

  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, index) => index + 1);
  }

  const pages = new Set<number>([1, pageCount, current]);

  for (const offset of [-2, -1, 1, 2]) {
    const page = current + offset;
    if (page > 1 && page < pageCount) pages.add(page);
  }

  if (current <= 4) {
    for (const page of [2, 3, 4, 5]) {
      if (page < pageCount) pages.add(page);
    }
  }

  if (current >= pageCount - 3) {
    for (const page of [
      pageCount - 4,
      pageCount - 3,
      pageCount - 2,
      pageCount - 1,
    ]) {
      if (page > 1) pages.add(page);
    }
  }

  const sorted = [...pages].sort((a, b) => a - b);
  const tokens: PageToken[] = [];

  for (const page of sorted) {
    const previous = tokens[tokens.length - 1];

    if (typeof previous === "number" && page - previous > 1) {
      tokens.push("ellipsis");
    }

    tokens.push(page);
  }

  return tokens;
}
