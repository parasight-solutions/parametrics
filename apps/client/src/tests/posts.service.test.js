import { describe, expect, it, vi } from "vitest";
import api from "../services/api.service";
import { buildCreatePostFormData, postsEndpoints } from "../services/posts.service";

vi.mock("./api.service", () => ({
  default: { post: vi.fn(), patch: vi.fn() },
}));

describe("buildCreatePostFormData", () => {
  it("serializes scalar values and gives a file priority over URL", () => {
    const file = new File(["x"], "x.png", { type: "image/png" });
    const form = buildCreatePostFormData({
      locationId: "l1",
      publishNow: false,
      scheduleAt: null,
      imageUrl: "https://example.com/x",
      imageFile: file,
    });
    expect(form.get("locationId")).toBe("l1");
    expect(form.get("publishNow")).toBe("false");
    expect(form.get("scheduleAt")).toBeNull();
    expect(form.get("imageFile")).toBe(file);
    expect(form.get("imageUrl")).toBeNull();
  });

  it("preserves the UTC ISO schedule in create multipart data", () => {
    const form = buildCreatePostFormData({
      publishNow: false,
      scheduleAt: "2026-11-30T12:30:00.000Z",
    });
    expect(form.get("scheduleAt")).toBe("2026-11-30T12:30:00.000Z");
  });
});

describe("postsEndpoints.updatePost", () => {
  it("preserves the UTC ISO schedule in edit JSON", () => {
    const body = {
      publishNow: false,
      scheduleAt: "2026-11-30T12:30:00.000Z",
    };
    postsEndpoints.updatePost("post-1", body);
    expect(api.patch).toHaveBeenCalledWith("/posts/post-1", body);
  });
});

describe("postsEndpoints.syncPosts", () => {
  it("posts only the selected ParaMetrics location id", () => {
    postsEndpoints.syncPosts({ locationId: "loc-1" });
    expect(api.post).toHaveBeenCalledWith("/posts/sync", {
      locationId: "loc-1",
    });
  });
});
