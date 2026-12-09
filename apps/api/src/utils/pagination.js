export function parsePaginationParams(
  query = {},
  { defaultPage = 1, defaultLimit = 12, maxLimit = 100 } = {},
) {
  const rawLimit = String(query.limit ?? "").toLowerCase();
  const fetchAll =
    query.all === "true" || rawLimit === "all";

  const parsedPage = Number.parseInt(query.page, 10);
  const page =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : defaultPage;

  if (fetchAll) {
    return {
      page: 1,
      limit: maxLimit,
      skip: 0,
      fetchAll: true,
    };
  }

  const parsedLimit = Number.parseInt(query.limit, 10);
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? Math.min(maxLimit, parsedLimit)
      : defaultLimit;

  return {
    page,
    limit,
    skip: (page - 1) * limit,
    fetchAll: false,
  };
}

export function buildPaginationMeta({ page, limit, totalItems }) {
  const safeTotal = Math.max(0, Number(totalItems) || 0);
  const safeLimit = Math.max(1, Number(limit) || 1);
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeLimit));
  const currentPage = Math.min(Math.max(1, Number(page) || 1), totalPages);

  return {
    page: currentPage,
    limit: safeLimit,
    totalItems: safeTotal,
    totalPages,
    hasNextPage: currentPage < totalPages,
    hasPrevPage: currentPage > 1,
  };
}
