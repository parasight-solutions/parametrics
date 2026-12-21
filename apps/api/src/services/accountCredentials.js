const emailPattern = /^[a-z0-9!#$%&'*+\-\/=?^_`{|}~]+(?:\.[a-z0-9!#$%&'*+\-\/=?^_`{|}~]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const newPasswordPattern = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

export function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function validEmail(email) {
  return email.length <= 254 && emailPattern.test(email);
}

export async function findAccountsByEmail(users, email, { checkLegacyCollisions = false } = {}) {
  const normalized = await users.findOne({ normalized_email: email });
  if (normalized && !checkLegacyCollisions) return [normalized];
  const literal = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = { email: new RegExp(`^${literal}$`, "i") };
  if (normalized) filter._id = { $ne: normalized._id };
  const legacy = await users.find(filter).limit(normalized ? 1 : 2).toArray();
  return normalized ? [normalized, ...legacy] : legacy;
}

export function isDuplicateEmail(error) {
  if (error?.code !== 11000) return false;
  const keys = Object.keys(error.keyPattern ?? {});
  if (keys.length) return keys.length === 1 && ["email", "normalized_email"].includes(keys[0]);
  return /\bindex:\s+uniq_users_(?:normalized_email|email)(?=\s|$)/.test(error.message ?? "");
}

export function newPasswordError(password) {
  if (typeof password !== "string" || !newPasswordPattern.test(password)) {
    return "Password must be at least 8 characters with letters, numbers, and 1 symbol.";
  }
  if (Buffer.byteLength(password) > 72) return "Password must be at most 72 UTF-8 bytes.";
  return null;
}
