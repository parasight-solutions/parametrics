const CSV_PAGE_SIZE = 100;
export const MAX_EXPORT_RECORDS = 10_000;

export async function fetchAllCsvRows({
  fetchPage,
  filters,
  recordsKey,
  signal,
  onProgress,
}) {
  const rows = [];
  const ids = new Set();
  let total;
  let totalPages = 1;
  const changed = () =>
    new Error("The results changed during export. Try exporting again.");

  for (let page = 1; page <= totalPages; page++) {
    signal.throwIfAborted();
    const { data } =
      (await fetchPage({ ...filters, page, perPage: CSV_PAGE_SIZE }, signal)) ??
      {};
    signal.throwIfAborted();
    const batch = data?.[recordsKey];
    const pagination = data?.pagination;
    if (
      !Array.isArray(batch) ||
      pagination?.page !== page ||
      pagination.perPage !== CSV_PAGE_SIZE ||
      !Number.isSafeInteger(pagination.total) ||
      pagination.total < 0 ||
      pagination.totalPages !== Math.ceil(pagination.total / CSV_PAGE_SIZE)
    ) {
      throw new Error(
        "The server returned invalid pagination. No CSV was downloaded.",
      );
    }

    if (page === 1) {
      ({ total, totalPages } = pagination);
      if (total > MAX_EXPORT_RECORDS) {
        throw new Error(
          "CSV export is limited to 10,000 records. Narrow the filters and try again.",
        );
      }
    }
    if (
      pagination.total !== total ||
      batch.length !== Math.min(CSV_PAGE_SIZE, total - rows.length)
    ) {
      throw changed();
    }
    for (const row of batch) {
      if (typeof row?.id !== "string" || !row.id.trim() || ids.has(row.id))
        throw changed();
      ids.add(row.id);
      rows.push(row);
    }
    onProgress(rows.length, total);
  }
  return rows;
}

function csvCell(value) {
  let cell = String(value ?? "");
  // Spreadsheet formulas can follow whitespace or control characters.
  if (typeof value === "string" && /^[\s\p{Cc}]*[=+\-@]/u.test(cell))
    cell = "'" + cell;
  return /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
}

export function serializeCsv(columns, rows) {
  const header = columns.map(([label]) => csvCell(label)).join(",");
  const records = rows.map((row) =>
    columns.map(([, read]) => csvCell(read(row))).join(","),
  );
  return "\uFEFF" + [header, ...records].join("\r\n") + "\r\n";
}

export function downloadCsv(csv, filename) {
  const anchor = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  try {
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
