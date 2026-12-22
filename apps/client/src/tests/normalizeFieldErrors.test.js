import { expect, test } from "vitest";
import normalizeFieldErrors from "../utils/normalizeFieldErrors";

test("combines trimmed messages while ignoring missing, malformed, or unsafe field errors", () => {
  expect(normalizeFieldErrors({ errors: [
    null, 42, [], { message: "General" }, { field: 42, message: "Bad field" },
    { field: " email ", message: " Required " }, { field: "email", message: "Required" },
    { field: "email", message: "Use a valid address" },
    { field: "address.country_id", message: "Choose a country" },
    { field: "rows.0.name", message: "Enter a name" },
    { field: "name", message: false }, { field: "name", message: " " },
    ...["__proto__.x", "x.constructor", "x.prototype.y", "root.server", "form", "a..b", "a."].map((field) => ({ field, message: "Unsafe" })),
  ] })).toEqual([
    ["email", "Required, Use a valid address"],
    ["address.country_id", "Choose a country"],
    ["rows.0.name", "Enter a name"],
  ]);
  expect(normalizeFieldErrors({ errors: {} })).toEqual([]);
});
