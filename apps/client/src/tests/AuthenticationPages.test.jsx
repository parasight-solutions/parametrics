// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { Outlet } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "../App";
import { AuthContext } from "../context/auth/useAuth";
import { NotificationContext } from "../context/notification/useNotify";
import { authEndpoints } from "../services/auth.service";

vi.mock("../layout/PrivateLayout", () => ({ default: () => <Outlet /> }));
vi.mock("../pages/private/Dashboard", () => ({ default: () => <h1>Dashboard fixture</h1> }));

let container;
let root;
const notify = { msgSuccess: vi.fn(), msgError: vi.fn() };
const login = vi.fn();

function Shell({ authenticated }) {
  const [isAuthenticated, setAuthenticated] = useState(authenticated);
  return (
    <AuthContext.Provider value={{
      isAuthenticated, authLoading: false,
      login: (user) => { login(user); setAuthenticated(true); },
    }}>
      <NotificationContext.Provider value={{ notify }}><App /></NotificationContext.Provider>
    </AuthContext.Provider>
  );
}

const render = async (path, state = null, authenticated = false) => {
  history.replaceState({ usr: state }, "", path);
  await act(async () => root.render(<Shell authenticated={authenticated} />));
};

const edit = (id, value) => {
  const input = container.querySelector(`#${id}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

const submit = () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
const fillSignup = () => act(async () => {
  edit("first_name", " Ada ");
  edit("email", " Ada@Example.COM ");
  edit("password", "Example123!");
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  login.mockClear();
  notify.msgSuccess.mockClear();
  notify.msgError.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

test("signup validates input, prevents simultaneous submissions, and prefills only email on sign-in", async () => {
  const pending = Promise.withResolvers();
  const register = vi.spyOn(authEndpoints, "register").mockReturnValue(pending.promise);
  await render("/signup");
  await act(async () => { edit("first_name", "   "); edit("email", "invalid"); edit("password", "short"); });
  await act(async () => submit());
  expect(register).not.toHaveBeenCalled();
  expect(container.textContent).toContain("First name is required");
  expect(container.textContent).toContain("Enter a valid email");
  expect(container.textContent).toContain("Password must be at least 8");
  await fillSignup();
  await act(async () => edit("password", `Ab1!${"é".repeat(35)}`));
  await act(async () => submit());
  expect(register).not.toHaveBeenCalled();
  expect(container.textContent).toContain("72 UTF-8 bytes");
  await fillSignup();
  await act(async () => { submit(); submit(); });
  expect(register).toHaveBeenCalledExactlyOnceWith({
    first_name: "Ada", last_name: "", email: "ada@example.com", password: "Example123!",
  });
  expect(container.querySelector("fieldset").disabled).toBe(true);
  expect(container.querySelector('[aria-disabled="true"]').hasAttribute("href")).toBe(false);
  await act(async () => pending.resolve({ statusCode: 201, success: true, data: null, message: "Registration successful. Please sign in." }));
  expect(location.pathname).toBe("/signin");
  expect(container.querySelector("#email").value).toBe("ada@example.com");
  expect(container.querySelector("#password").value).toBe("");
  expect(history.state.usr).toEqual({ email: "ada@example.com" });
  expect(notify.msgSuccess).toHaveBeenCalledOnce();
  expect(login).not.toHaveBeenCalled();
});

test("signup retains inputs and shows duplicate and network errors inline", async () => {
  const register = vi.spyOn(authEndpoints, "register")
    .mockRejectedValueOnce({ statusCode: 409, message: "An account already uses this email." })
    .mockRejectedValueOnce({ message: "Service unavailable" });
  await render("/signup");
  await fillSignup();
  await act(async () => submit());
  expect(container.querySelector('[role="alert"]').textContent).toContain("An account already uses this email.");
  expect(container.querySelector("#password").value).toBe("Example123!");
  await act(async () => submit());
  expect(register).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]').textContent).toContain("Service unavailable");
  expect(notify.msgError).not.toHaveBeenCalled();
});

test("sign-in goes to the dashboard even when a previous destination is present", async () => {
  const send = vi.spyOn(authEndpoints, "login")
    .mockRejectedValueOnce({ statusCode: 401, errors: [{ code: "invalid" }] })
    .mockResolvedValueOnce({ data: { user: { id: "fixture" } } });
  await render("/signin", { from: { pathname: "/reports", search: "?period=7", hash: "#overview" } });
  const google = [...container.querySelectorAll("a")].find((link) => link.textContent.includes("Continue with Google"));
  const target = new URL(google.href);
  expect(target.pathname).toMatch(/\/auth\/google\/start$/);
  expect(target.searchParams.get("returnOrigin")).toBe(location.origin);
  await act(async () => { edit("email", "ada@example.com"); edit("password", "Example123!"); });
  await act(async () => submit());
  expect(container.querySelector('[role="alert"]').textContent).toContain("Invalid email or password.");
  await act(async () => submit());
  expect(send).toHaveBeenCalledTimes(2);
  expect(login).toHaveBeenCalledWith({ id: "fixture" });
  expect(`${location.pathname}${location.search}${location.hash}`).toBe("/dashboard");
});

test("guests can sign in from home and authenticated users go to the dashboard", async () => {
  await render("/dashboard?period=7");
  expect(location.pathname).toBe("/");
  const signin = [...container.querySelectorAll("button")].find((button) => button.textContent.trim() === "Sign in to ParaMetrics");
  await act(async () => signin.click());
  expect(location.pathname).toBe("/signin");
  expect(history.state.usr ?? null).toBeNull();
  await act(async () => root.render(null));
  await render("/signin", null, true);
  expect(location.pathname).toBe("/dashboard");
});

test("the guest navigation opens on the right and closes on Escape or navigation", async () => {
  await render("/");
  const trigger = container.querySelector('button[aria-label="Open navigation"]');
  const drawer = document.getElementById(trigger.getAttribute("aria-controls"));
  const panel = drawer.closest("aside");
  expect(panel.classList.contains("right-0")).toBe(true);
  expect(panel.classList.contains("translate-x-full")).toBe(true);
  expect(drawer.hasAttribute("inert")).toBe(true);

  await act(async () => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(panel.classList.contains("translate-x-0")).toBe(true);
  const close = drawer.querySelector('button[aria-label="Close navigation"]');
  expect(document.activeElement).toBe(close);
  await act(async () => close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);

  await act(async () => trigger.click());
  await act(async () => drawer.querySelector('a[href="/privacy-policy"]').click());
  expect(location.pathname).toBe("/privacy-policy");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});
