const addressLimits = {
  line1: 200,
  line2: 200,
  city: 100,
  state: 100,
  postal_code: 30,
  country: 100,
};

const storedText = (value) => typeof value === "string" ? value : null;
const geography = ["country", "state", "city"];
const geographyKeys = geography.flatMap((field) => [field, `${field}_id`]);
const validId = (value) => Number.isSafeInteger(value) && value > 0;

export class InvalidProfileGeography extends Error {}

export function publicUser(user) {
  return {
    id: String(user.id),
    email: user.email,
    role: user.role || "user",
    first_name: storedText(user.first_name),
    last_name: storedText(user.last_name),
    full_name: storedText(user.full_name),
    mobile_no: storedText(user.mobile_no),
    address: Object.fromEntries(
      [
        ...Object.keys(addressLimits).map((key) => [key, storedText(user.address?.[key])]),
        ...geography.map((field) => {
          const key = `${field}_id`;
          return [key, validId(user.address?.[key]) ? user.address[key] : null];
        }),
      ],
    ),
    image: user.avatar_key && typeof user.image?.url === "string" ? { url: user.image.url } : null,
    authMethods: {
      google: Boolean(user.oauth_provider === "google" && user.oauth_sub),
      password: typeof user.password === "string" && user.password.length > 0,
    },
  };
}

const isRecord = (value) => value && typeof value === "object" && !Array.isArray(value);

function profileText(value, name, max, required = false) {
  if (value == null && !required) return null;
  if (typeof value !== "string") throw new Error(`${name} must be text`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new Error(`${name} is required`);
  if (trimmed.length > max) throw new Error(`${name} must be at most ${max} characters`);
  return trimmed || null;
}

export function validateProfile(body) {
  const fields = ["first_name", "last_name", "mobile_no", "address"];
  if (!isRecord(body) || Object.keys(body).some((key) => !fields.includes(key))) {
    throw new Error("Only name, mobile number and address can be updated");
  }
  const problems = [];
  const text = (field, ...args) => {
    try {
      return profileText(...args);
    } catch (error) {
      problems.push({ field, message: error.message });
      return null;
    }
  };
  const first_name = text("first_name", body.first_name, "First name", 100, true);
  const changes = { first_name };
  if (Object.hasOwn(body, "last_name")) {
    changes.last_name = text("last_name", body.last_name, "Last name", 100);
  }
  if (Object.hasOwn(body, "mobile_no")) {
    const mobile = text("mobile_no", body.mobile_no, "Mobile number", 40);
    if (mobile && (!/^\+?[\d ().-]+$/.test(mobile) || !/\d/.test(mobile))) {
      problems.push({ field: "mobile_no", message: "Enter a valid mobile number" });
    }
    changes.mobile_no = mobile;
  }
  if (Object.hasOwn(body, "address")) {
    const address = body.address;
    if (address !== null && (!isRecord(address) || Object.keys(address).some((key) =>
      !Object.hasOwn(addressLimits, key) && !geographyKeys.includes(key)))) {
      problems.push({ message: "Enter a valid address" });
    } else {
      const addressChanges = {};
      for (const [key, max] of Object.entries(addressLimits)) {
        if (address === null || Object.hasOwn(address, key)) {
          addressChanges[key] = text(`address.${key}`, address?.[key], key.replace("_", " "), max);
        }
      }
      for (const field of geography) {
        const key = `${field}_id`;
        if (address !== null && !Object.hasOwn(address, key)) continue;
        const value = address === null ? null : address[key];
        if (value !== null && !validId(value)) {
          problems.push({ field: `address.${key}`, message: `${key} must be a positive integer or null` });
        }
        addressChanges[key] = value;
      }
      changes.address = addressChanges;
    }
  }
  if (problems.length) throw Object.assign(new Error(problems[0].message), { problems });
  return changes;
}

const collectionNames = { country: "geo_countries", state: "geo_states", city: "geo_cities" };
const sameName = (a, b) => (a || "").toLowerCase() === (b || "").toLowerCase();
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function lookupGeography(collection, field, scope, id, name) {
  if (!scope || (id != null && !validId(id)) || (id == null && !name)) return null;
  const rows = await collection(collectionNames[field]);
  const projection = { projection: { _id: 0, id: 1, name: 1 } };
  if (id != null) return rows.findOne({ ...scope, id }, projection);
  const matches = await rows.find({
    ...scope,
    name: { $regex: `^${escapeRegex(name)}$`, $options: "i" },
  }, projection).limit(2).toArray();
  return matches.length === 1 ? matches[0] : null;
}

// Raw snapshot fields are used for the compare-and-set, including legacy names and missing IDs.
export function addressMatch(address) {
  return Object.fromEntries(geographyKeys.map((key) => [
    `address.${key}`, { $eq: address?.[key] ?? null },
  ]));
}

export async function resolveProfileAddress(address, patch, collection) {
  const saved = address ?? {};
  const options = {};
  const changes = { ...patch };
  const editingGeography = patch && geographyKeys.some((key) => Object.hasOwn(patch, key));
  let parentChanged = false;
  let parentCleared = false;

  for (const field of geography) {
    const idKey = `${field}_id`;
    const hasId = Boolean(patch && Object.hasOwn(patch, idKey));
    const hasName = Boolean(patch && Object.hasOwn(patch, field));
    const changedName = hasName && !sameName(patch[field], storedText(saved[field]));
    const explicitClear = hasId ? patch[idKey] === null : hasName && patch[field] === null;
    const clear = explicitClear || parentCleared || (parentChanged && !hasId && !hasName);
    const scope = field === "country" ? {} : options.country && (
      field === "state" ? { country_id: options.country.value } :
        options.state && { country_id: options.country.value, state_id: options.state.value }
    );
    const priorId = saved[idKey];
    const id = hasId ? patch[idKey] : changedName || parentChanged ? null : priorId;
    const name = hasName ? patch[field] : storedText(saved[field]);
    const row = clear ? null : await lookupGeography(collection, field, scope, id, name);

    if (hasId && patch[idKey] !== null && !row) {
      throw Object.assign(new InvalidProfileGeography(`Invalid ${field} for this address`), { field: `address.${idKey}` });
    }
    options[field] = row ? { value: row.id, label: row.name } : null;

    if (clear || hasId || hasName) {
      changes[idKey] = clear ? null : (row?.id ?? id ?? null);
      changes[field] = clear ? null : (row?.name ?? name);
    } else if (editingGeography && priorId == null && row) {
      changes[idKey] = row.id;
      changes[field] = row.name;
    }

    if (explicitClear) parentCleared = true;
    if (explicitClear || (!hasId && changedName) || (hasId && row.id !== priorId)) {
      // Adding the ID to the same uniquely resolved legacy name preserves its descendants.
      const legacyMatch = hasId && row && priorId == null && sameName(row.name, storedText(saved[field]))
        ? await lookupGeography(collection, field, scope, null, saved[field])
        : null;
      if (!legacyMatch || legacyMatch.id !== row.id) parentChanged = true;
    }
  }

  return { options, changes };
}
