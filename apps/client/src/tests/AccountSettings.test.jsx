// @vitest-environment happy-dom
import { act, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import App from "../App";
import UploadUserImage from "../components/UploadUserImage";
import { AuthContext } from "../context/auth/useAuth";
import { LocationContext } from "../context/location/useLocation";
import { NotificationContext } from "../context/notification/useNotify";
import ChangePassword from "../pages/private/ChangePassword";
import UserProfile from "../pages/private/UserProfile";
import { userEndpoints } from "../services/user.service";

vi.mock("../pages/private/AIProfile", () => ({ default: () => <p>Location AI Profile</p> }));
vi.mock("../layout/PrivateLayout", async () => {
  const { Outlet } = await import("react-router-dom");
  return { default: () => <Outlet /> };
});

const account = {
  id: "user-a",
  email: "ada@example.com",
  full_name: "Ada Lovelace",
  authMethods: { google: true, password: false },
  image: { url: "https://example.com/profile.webp" },
};
const notify = { msgSuccess: vi.fn(), msgError: vi.fn() };
let root;
let container;

function TestAccount({ children, initialUser }) {
  const [user, setUser] = useState(initialUser);
  const updateUser = useCallback((id, patch) => {
    setUser((old) => old?.id === id ? { ...old, ...patch } : old);
  }, []);
  return (
    <AuthContext.Provider value={{
      user,
      isAuthenticated: Boolean(user),
      updateUser,
      login: setUser,
    }}>
      <NotificationContext.Provider value={{ notify }}>
        <LocationContext.Provider value={{}}>{children}</LocationContext.Provider>
        <output>{user?.full_name}</output>
      </NotificationContext.Provider>
    </AuthContext.Provider>
  );
}

const render = (component, initialUser = account) =>
  act(async () => root.render(<TestAccount initialUser={initialUser}>{component}</TestAccount>));
const field = (id) => container.querySelector(`#${id}`);
const button = (label) => container.querySelector(`button[aria-label="${label}"]`);
const edit = (id, value) => {
  const input = field(id);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const submit = () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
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

it("loads legacy names, validates the profile, preserves edits on error, and updates shared account state on save", async () => {
  const loading = Promise.withResolvers();
  vi.spyOn(userEndpoints, "getCurrentUser").mockReturnValue(loading.promise);
  const save = vi.spyOn(userEndpoints, "updateUser")
    .mockRejectedValueOnce({ message: "Could not save" })
    .mockResolvedValueOnce({ data: { user: { ...account, first_name: "Ada", last_name: "Byron", full_name: "Ada Byron" } } });
  await render(<UserProfile />);
  expect(container.textContent).toContain("Loading your profile");
  await act(async () => loading.resolve({ data: { user: account } }));
  expect(field("first-name").value).toBe("Ada");
  expect(field("last-name").value).toBe("Lovelace");
  expect(field("email").readOnly).toBe(true);
  await act(async () => edit("last-name", " "));
  await act(async () => submit());
  expect(save).not.toHaveBeenCalled();
  await act(async () => edit("last-name", "Byron"));
  await act(async () => submit());
  expect(notify.msgError).toHaveBeenCalledWith("Could not save");
  expect(field("last-name").value).toBe("Byron");
  await act(async () => submit());
  expect(save.mock.calls[1][0]).toMatchObject({ first_name: "Ada", last_name: "Byron" });
  expect(save.mock.calls[1][0]).not.toHaveProperty("email");
  expect(container.querySelector("output").textContent).toBe("Ada Byron");
});

it("maps a nested profile API error to the editable geography field", async () => {
  vi.spyOn(userEndpoints, "getCurrentUser").mockResolvedValue({ data: { user: account } });
  vi.spyOn(userEndpoints, "updateUser").mockRejectedValue({
    message: "Invalid country for this address",
    errors: [
      { field: "address.country_id", message: "Invalid country for this address" },
      { field: "email", message: "Read-only field" },
    ],
  });
  await render(<UserProfile />);
  await act(async () => submit());
  expect(field("country").closest(".col-span-1").textContent).toContain("Invalid country for this address");
  expect(container.textContent).not.toContain("Read-only field");
});

it("keeps profile photo actions available by tap, revokes previews, and restores the saved photo after failure", async () => {
  const pending = Promise.withResolvers();
  const update = vi.spyOn(userEndpoints, "updateUserImage").mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ data: { url: "https://example.com/new.webp" } });
  const remove = vi.spyOn(userEndpoints, "deleteUserImage").mockResolvedValue({ data: null });
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
  await render(<UploadUserImage />);
  const toggle = () => button("Profile photo options");
  expect(toggle().getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle().click());
  expect(toggle().getAttribute("aria-expanded")).toBe("true");
  await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  expect(toggle().getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle().click());
  const input = container.querySelector('input[type="file"]');
  const openPicker = vi.spyOn(input, "click");
  await act(async () => button("Upload profile photo").click());
  expect(openPicker).toHaveBeenCalledOnce();
  Object.defineProperty(input, "files", {
    value: [new File(["image"], "photo.png", { type: "image/png" })],
  });
  const choose = () => input.dispatchEvent(new Event("change", { bubbles: true }));
  await act(async () => choose());
  expect(toggle().disabled).toBe(true);
  expect(button("Remove profile photo")).toBeNull();
  expect(update.mock.calls[0][0].get("image").name).toBe("photo.png");
  expect(container.querySelector("img").getAttribute("src")).toBe("blob:preview");
  await act(async () => pending.reject({ message: "Upload failed" }));
  expect(revoke).toHaveBeenCalledWith("blob:preview");
  expect(notify.msgError).toHaveBeenCalledWith("Upload failed");
  expect(container.querySelector("img").getAttribute("src")).toBe(account.image.url);
  await act(async () => choose());
  expect(container.querySelector("img").getAttribute("src")).toBe("https://example.com/new.webp");
  expect(revoke).toHaveBeenCalledTimes(2);
  await act(async () => button("Remove profile photo").click());
  expect(remove).toHaveBeenCalledOnce();
  expect(button("Remove profile photo")).toBeNull();
});

it("lets a Google-only account set a password and immediately requires a current password afterwards", async () => {
  const change = vi.spyOn(userEndpoints, "changePassword")
    .mockResolvedValue({ message: "Password set.", data: { requiresLogin: false } });
  await render(<ChangePassword />);
  expect(container.textContent).toContain("Set password");
  expect(field("current-password")).toBeNull();
  const fill = (value) => act(async () => {
    edit("new-password", value);
    edit("confirm-password", value);
  });
  await fill(`Aa1!${"é".repeat(35)}`);
  await act(async () => submit());
  expect(change).not.toHaveBeenCalled();
  expect(container.textContent).toContain("72 UTF-8 bytes");
  await fill("Newpassword1!");
  await act(async () => submit());
  expect(change).toHaveBeenCalledExactlyOnceWith({ newPassword: "Newpassword1!" });
  expect(notify.msgSuccess).toHaveBeenCalledWith("Password set.");
  expect(container.textContent).toContain("Change password");
  expect(field("current-password").value).toBe("");
  await fill("Otherpassword1!");
  await act(async () => submit());
  expect(change).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("Enter your current password");
});

it("shows password support guidance when neither sign-in method is configured", async () => {
  await render(<ChangePassword />, { ...account, authMethods: { google: false, password: false } });
  expect(container.textContent).toContain("Contact support");
  expect(container.querySelector("form")).toBeNull();
});

it("releases an active photo preview when the component unmounts", async () => {
  const pending = Promise.withResolvers();
  vi.spyOn(userEndpoints, "updateUserImage").mockReturnValue(pending.promise);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pending");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  await render(<UploadUserImage />);
  const input = container.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", {
    value: [new File(["image"], "photo.webp", { type: "image/webp" })],
  });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await render(null);
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:pending");
  await act(async () => pending.reject({ message: "Upload failed" }));
  expect(revoke).toHaveBeenCalledTimes(1);
});

it("confirms a new password before sending it and clears the form after success", async () => {
  const change = vi.spyOn(userEndpoints, "changePassword").mockResolvedValue({ data: { requiresLogin: false } });
  await render(<ChangePassword />, { ...account, authMethods: { google: true, password: true } });
  await act(async () => {
    edit("current-password", "previous passphrase");
    edit("new-password", "Newpassphrase1!");
    edit("confirm-password", "wrong passphrase");
  });
  await act(async () => submit());
  expect(change).not.toHaveBeenCalled();
  await act(async () => edit("confirm-password", "Newpassphrase1!"));
  await act(async () => submit());
  expect(change).toHaveBeenCalledWith({ currentPassword: "previous passphrase", newPassword: "Newpassphrase1!" });
  expect(field("current-password").value).toBe("");
  expect(field("new-password").value).toBe("");
  expect(field("confirm-password").value).toBe("");
});

it.each([
  ["/ai-profile", "Location AI Profile"],
  ["/account/profile", "My Profile"],
  ["/account/security", "Security"],
])("keeps %s available through the authenticated router", async (route, title) => {
  vi.spyOn(userEndpoints, "getCurrentUser").mockResolvedValue({ data: { user: account } });
  history.replaceState(null, "", route);
  await render(<App />);
  expect(container.textContent).toContain(title);
});
