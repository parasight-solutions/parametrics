const addressLimits = {
  line1: 200,
  line2: 200,
  city: 100,
  state: 100,
  postal_code: 30,
  country: 100,
};

const storedText = (value) => typeof value === "string" ? value : null;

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
      Object.keys(addressLimits).map((key) => [key, storedText(user.address?.[key])]),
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
  const first_name = profileText(body.first_name, "First name", 100, true);
  const last_name = profileText(body.last_name, "Last name", 100, true);
  const changes = { first_name, last_name, full_name: `${first_name} ${last_name}` };
  if (Object.hasOwn(body, "mobile_no")) {
    const mobile = profileText(body.mobile_no, "Mobile number", 40);
    if (mobile && (!/^\+?[\d ().-]+$/.test(mobile) || !/\d/.test(mobile))) {
      throw new Error("Enter a valid mobile number");
    }
    changes.mobile_no = mobile;
  }
  if (Object.hasOwn(body, "address")) {
    const address = body.address;
    if (address !== null && (!isRecord(address) || Object.keys(address).some((key) => !Object.hasOwn(addressLimits, key)))) {
      throw new Error("Enter a valid address");
    }
    const addressChanges = {};
    for (const [key, max] of Object.entries(addressLimits)) {
      if (address === null || Object.hasOwn(address, key)) {
        addressChanges[key] = profileText(address?.[key], key.replace("_", " "), max);
      }
    }
    changes.address = addressChanges;
  }
  return changes;
}
