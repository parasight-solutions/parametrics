const fieldPath = /^[a-z_][a-z0-9_]*(?:\.(?:[a-z_][a-z0-9_]*|\d+))*$/i;
const reserved = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "root",
  "form",
]);

export default function normalizeFieldErrors(error) {
  const entries = Array.isArray(error?.errors) ? error.errors : [];

  const fieldErrors = new Map();

  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const field = typeof entry.field === "string" ? entry.field.trim() : "";
    const message =
      typeof entry.message === "string" ? entry.message.trim() : "";
    if (
      !message ||
      !fieldPath.test(field) ||
      field.split(".").some((segment) => reserved.has(segment.toLowerCase()))
    ) {
      continue;
    }

    const messages = fieldErrors.get(field) ?? new Set();

    messages.add(message);
    fieldErrors.set(field, messages);
  }

  return Array.from(fieldErrors, ([field, messages]) => [
    field,
    [...messages].join(", "),
  ]);
}
