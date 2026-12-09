export default function Pagination({
  pagination,
  onPageChange,
  onLimitChange,
  limitOptions = [10, 15, 25, 50],
}) {
  if (!pagination) return null;
  const { page, limit, totalItems, totalPages, hasNextPage, hasPrevPage } =
    pagination;

  if (totalItems === 0) return null;

  const startItem = (page - 1) * limit + 1;
  const endItem = Math.min(page * limit, totalItems);

  // Build compact page button list (with ellipsis when totalPages > 7)
  const pages = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i += 1) pages.push(i);
  } else {
    pages.push(1);
    if (page > 3) pages.push("...");
    for (
      let i = Math.max(2, page - 1);
      i <= Math.min(totalPages - 1, page + 1);
      i += 1
    ) {
      pages.push(i);
    }
    if (page < totalPages - 2) pages.push("...");
    pages.push(totalPages);
  }

  return (
    <div
      className="row-between"
      style={{
        padding: "0.75rem 1rem",
        borderTop: "1px solid var(--border)",
        flexWrap: "wrap",
        gap: "0.75rem",
      }}
    >
      <div className="row" style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
        <span>
          Showing <strong>{startItem}</strong>–<strong>{endItem}</strong> of{" "}
          <strong>{totalItems}</strong>
        </span>
        {onLimitChange && (
          <select
            className="select"
            style={{ width: 92, padding: "0.2rem 0.45rem", fontSize: 12 }}
            value={limit}
            onChange={(e) => onLimitChange(Number(e.target.value))}
            aria-label="Items per page"
          >
            {limitOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt} / page
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="row" style={{ gap: "0.3rem" }}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!hasPrevPage}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </button>

        {pages.map((item, idx) =>
          item === "..." ? (
            <span
              key={`ellipsis-${idx}`}
              style={{
                padding: "0 0.35rem",
                color: "var(--text-muted)",
                fontSize: 12,
              }}
            >
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              className={`btn btn-sm ${item === page ? "btn-primary" : "btn-ghost"}`}
              onClick={() => onPageChange(item)}
            >
              {item}
            </button>
          ),
        )}

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!hasNextPage}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}