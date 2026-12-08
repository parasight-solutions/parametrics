import test from "node:test";
import assert from "node:assert/strict";
import { deleteLocalPost, fetchMultiDailyMetricsTimeSeries, listLocations } from "./google.js";

const POST_NAME = "accounts/123/locations/456/localPosts/789";

function withFetch(response, run) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (...args) => {
    calls.push(args);
    return typeof response === "function" ? response(...args) : response;
  };
  return Promise.resolve()
    .then(() => run(calls))
    .finally(() => {
      globalThis.fetch = originalFetch;
    });
}

test("listLocations follows provider pagination within the requested Google account", async () => {
  await withFetch((url) => {
    const pageToken = new URL(url).searchParams.get("pageToken");
    const body = pageToken
      ? { locations: [{ name: "locations/2" }] }
      : { locations: [{ name: "locations/1" }], nextPageToken: "page-two" };
    return { ok: true, text: async () => JSON.stringify(body) };
  }, async (calls) => {
    const result = await listLocations("test-token", "accounts/123");
    assert.deepEqual(result.locations.map(({ name }) => name), ["locations/1", "locations/2"]);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(([url]) => new URL(url).pathname === "/v1/accounts/123/locations"));
    assert.equal(new URL(calls[1][0]).searchParams.get("pageToken"), "page-two");
  });
});

test("performance fetch forwards metrics, date bounds and cancellation through body reading", async () => {
  const controller = new AbortController();
  const timeout = new DOMException("fixture timeout", "TimeoutError");
  await withFetch({
    ok: true,
    text: async () => {
      controller.abort(timeout);
      throw timeout;
    },
  }, async (calls) => {
    await assert.rejects(fetchMultiDailyMetricsTimeSeries("locations/20", "fixture-token", {
      dailyMetrics: ["WEBSITE_CLICKS", "CALL_CLICKS"], signal: controller.signal,
      startDate: { year: 2024, month: 2, day: 29 }, endDate: { year: 2024, month: 3, day: 1 },
    }), { name: "TimeoutError" });
    assert.equal(calls.length, 1);
    const [url, options] = calls[0];
    const { searchParams } = new URL(url);
    assert.equal(options.signal, controller.signal);
    assert.deepEqual(searchParams.getAll("dailyMetrics"), ["WEBSITE_CLICKS", "CALL_CLICKS"]);
    assert.equal(searchParams.get("dailyRange.start_date.day"), "29");
    assert.equal(searchParams.get("dailyRange.end_date.month"), "3");
  });
});

test("deleteLocalPost sends the exact Google DELETE request without a body", async () => {
  await withFetch(
    { ok: true, status: 204, text: async () => "" },
    async (calls) => {
      const result = await deleteLocalPost(
        { access_token: "test-access-token" },
        POST_NAME,
      );

      assert.deepEqual(result, {});
      assert.equal(calls.length, 1);
      assert.equal(
        calls[0][0],
        `https://mybusiness.googleapis.com/v4/${POST_NAME}`,
      );
      assert.equal(calls[0][1].method, "DELETE");
      assert.equal(
        calls[0][1].headers.Authorization,
        "Bearer test-access-token",
      );
      assert.equal("body" in calls[0][1], false);
      assert.ok(calls[0][1].signal instanceof AbortSignal);
    },
  );
});

test("deleteLocalPost rejects malformed names before making a request", async () => {
  for (const name of [
    "",
    "post-uuid",
    "accounts/1/locations/2",
    "accounts/1/locations/2/localPosts",
  ]) {
    await withFetch(
      { ok: true, status: 204, text: async () => "" },
      async (calls) => {
        await assert.rejects(
          deleteLocalPost("test-access-token", name),
          (error) => error.code === "invalid_local_post_name",
        );
        assert.equal(calls.length, 0);
      },
    );
  }
});

test("deleteLocalPost preserves Google status and parsed error details", async () => {
  const body = {
    error: { code: 404, message: "Requested entity was not found." },
  };
  await withFetch(
    { ok: false, status: 404, text: async () => JSON.stringify(body) },
    async () => {
      await assert.rejects(
        deleteLocalPost("test-access-token", POST_NAME),
        (error) => error.status === 404 && error.body?.error?.code === 404,
      );
    },
  );
});
