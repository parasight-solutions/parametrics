import { describe, expect, it } from "vitest";

import { getLoginErrorMessage } from "../pages/authentication/loginHelpers";

describe("getLoginErrorMessage", () => {
  it("uses a backend message when one is provided", () => {
    expect(
      getLoginErrorMessage({
        statusCode: 403,
        message: "Account is disabled",
        errors: [{ code: "account_disabled", message: "Account is disabled" }],
      }),
    ).toBe("Account is disabled");
  });

  it("uses a clear credentials message for the backend invalid code", () => {
    expect(
      getLoginErrorMessage({
        statusCode: 401,
        message: "Invalid email or password",
        errors: [{ code: "invalid", message: "Invalid email or password" }],
      }),
    ).toBe("Invalid email or password.");
  });

  it("falls back when no safe backend message exists", () => {
    expect(getLoginErrorMessage(new Error("Network Error"))).toBe(
      "Unable to sign in. Please try again.",
    );
  });
});
