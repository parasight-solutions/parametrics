import { expect, test, vi } from "vitest";
import { fetchAllCsvRows, MAX_EXPORT_RECORDS, serializeCsv } from "../utils/filteredCsv";
import { postsCsvColumns, reviewsCsvColumns } from "../utils/listCsvColumns";
import { listDateRangeError } from "../utils/listDateFilters";

const filters = { locationId: "location", keyword: "blue", status: "all", startDate: "2026-12-01", endDate: "2026-12-11" };
const resultFor = (rows, key, { page, perPage }) => ({
  data: {
    [key]: rows.slice((page - 1) * perPage, page * perPage),
    pagination: { page, perPage, total: rows.length, totalPages: Math.ceil(rows.length / perPage) },
  },
});

test.each([0, 1, 100, 101, 231])("exports all %i rows in sequential filtered batches", async (count) => {
  const source = Array.from({ length: count }, (_, i) => ({ id: String(i), summary: `Post ${i}` }));
  const signal = new AbortController().signal;
  const fetchPage = vi.fn(async (query) => resultFor(source, "posts", query));
  const onProgress = vi.fn();
  const rows = await fetchAllCsvRows({ fetchPage, filters, recordsKey: "posts", signal, onProgress });
  expect(rows).toEqual(source);
  expect(fetchPage.mock.calls).toEqual(Array.from({ length: Math.max(1, Math.ceil(count / 100)) }, (_, i) => [
    { ...filters, page: i + 1, perPage: 100 }, signal,
  ]));
  expect(onProgress).toHaveBeenLastCalledWith(count, count);
});

test.each(["duplicate", "changed total", "missing row", "bad envelope", "limit"])("rejects %s instead of returning a partial export", async (defect) => {
  const rows = Array.from({ length: 101 }, (_, i) => ({ id: String(i) }));
  const fetchPage = vi.fn(async (query) => {
    if (defect === "bad envelope") return { data: [] };
    const result = resultFor(rows, "reviews", query);
    if (defect === "limit") {
      result.data.pagination.total = MAX_EXPORT_RECORDS + 1;
      result.data.pagination.totalPages = Math.ceil((MAX_EXPORT_RECORDS + 1) / 100);
    }
    if (query.page === 2) {
      if (defect === "duplicate") result.data.reviews = [rows[0]];
      if (defect === "changed total") result.data.pagination.total++;
      if (defect === "missing row") result.data.reviews = [];
    }
    return result;
  });
  await expect(fetchAllCsvRows({ fetchPage, filters, recordsKey: "reviews", signal: new AbortController().signal,
    onProgress: vi.fn() })).rejects.toThrow(defect === "limit" ? /10,000/ : /changed|invalid pagination/);
});

test("an aborted response stops the batch sequence", async () => {
  const controller = new AbortController();
  const fetchPage = vi.fn(() => {
    controller.abort();
    return resultFor([], "posts", { page: 1, perPage: 100 });
  });
  await expect(fetchAllCsvRows({ fetchPage, filters, recordsKey: "posts", signal: controller.signal, onProgress: vi.fn() }))
    .rejects.toHaveProperty("name", "AbortError");
  expect(fetchPage).toHaveBeenCalledOnce();
});

test("CSV preserves Unicode and multiline fields, quotes correctly, and escapes formulas", () => {
  const columns = [["Text", (row) => row.text], ["Numeric", (row) => row.number]];
  const values = [
    { text: 'Café, "ठीक"\r\nLine', number: -5 },
    { text: " \t=2+2", number: 4 },
    { text: "+formula" },
    { text: "-formula" },
    { text: "@formula" },
    { text: "\r\n@formula" },
  ];
  expect(serializeCsv(columns, values)).toBe(
    "\uFEFFText,Numeric\r\n" +
    '"Café, ""ठीक""\r\nLine",-5\r\n' +
    "' \t=2+2,4\r\n'+formula,\r\n'-formula,\r\n'@formula,\r\n\"'\r\n@formula\",\r\n",
  );
});

test("columns show UTC with a Google publication fallback, and unknown dates stay blank", () => {
  const csv = serializeCsv(postsCsvColumns, [
    { summary: "Known", status: "published", provider_created_at: "2026-12-07T23:30:00+05:30", provider_post_url: "https://posts.gle/known" },
    { summary: "Unknown", status: "published", created_at: "2026-12-07T23:30:00Z", provider_post_url: "javascript:alert(1)" },
  ]);
  expect(csv).toContain("Posted At (UTC)");
  expect(csv).toContain("Known,,published,,2026-12-07T18:00:00.000Z,https://posts.gle/known");
  expect(csv).toContain("Unknown,,published,,,,\r\n");
  expect(serializeCsv(postsCsvColumns, [{ status: "failed", provider_error: "raw diagnostic" }]))
    .toContain("failed,,,,Post publishing failed");
  expect(serializeCsv(reviewsCsvColumns("Central"), [{
    createTime: "2026-11-01T01:30:00-04:00", starRating: 5, reviewReply: { comment: "  " },
  }])).toContain("2026-11-01T05:30:00.000Z,,5,,Unreplied,  ,,Central");
});

test("date filter validation handles invalid links, reversed dates and unavailable location zones", () => {
  expect(listDateRangeError({ startDate: "2026-02-30" }, "loc", "UTC")).toMatch(/valid/);
  expect(listDateRangeError({ startDate: "2026-03-09", endDate: "2026-03-08" }, "loc", "UTC")).toMatch(/on or before/);
  expect(listDateRangeError({ startDate: "2026-03-08" }, "loc", null)).toMatch(/timezone/);
  expect(listDateRangeError({}, "loc", null)).toBe("");
  expect(listDateRangeError({ endDate: "2026-03-08" }, "all", null)).toBe("");
});
