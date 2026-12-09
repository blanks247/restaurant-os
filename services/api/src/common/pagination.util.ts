export interface CursorPaginationMeta {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export function normalizePageLimit(
  rawLimit?: string | number,
  defaultLimit: number = 25,
  maxLimit: number = 100,
): number {
  if (rawLimit === undefined || rawLimit === null || rawLimit === "") {
    return defaultLimit;
  }
  const parsed = typeof rawLimit === "number" ? rawLimit : Number(rawLimit);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return defaultLimit;
  }
  return Math.min(Math.floor(parsed), maxLimit);
}

/**
 * Slices a `limit + 1` Prisma query result into `{ items, pagination }`.
 * Requires deterministic `orderBy: [{ <timestamp>: 'desc' }, { id: 'desc' }]`
 * so cursor traversal never skips or duplicates records even on identical timestamps.
 */
export function buildCursorPage<T extends { id: string }>(
  rows: T[],
  limit: number,
): { items: T[]; pagination: CursorPaginationMeta } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].id : null;
  return {
    items,
    pagination: {
      limit,
      hasMore,
      nextCursor,
    },
  };
}
