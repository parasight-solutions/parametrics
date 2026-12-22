export default function normalizeFieldErrors(error) {
  const entries = Array.isArray(error?.errors) ? error.errors : [];

  const fieldErrors = new Map();

  for (const { field, message } of entries) {
    if (
      typeof field !== "string" ||
      !field.trim() ||
      typeof message !== "string" ||
      !message.trim()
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
