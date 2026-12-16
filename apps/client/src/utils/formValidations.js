const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_REGEX = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const MOBILE_REGEX = /^(?=.*\d)\+?[\d ().-]+$/;

const validateWebsite = {
  validate: (value) => {
    if (!value) return true;

    try {
      const url = new URL(value);
      return (
        ["http:", "https:"].includes(url.protocol) ||
        "Enter a valid website URL"
      );
    } catch {
      return "Enter a valid website URL";
    }
  },
};

const emailValidation = (requiredMessage = "Email is required!") => ({
  required: requiredMessage,
  pattern: {
    value: EMAIL_REGEX,
    message: "Enter a valid email address.",
  },
});

const passwordValidation = (requiredMessage = "Password is required!") => ({
  required: requiredMessage,
  pattern: {
    value: PASSWORD_REGEX,
    message:
      "Password must be at least 8 characters with letters, numbers, and 1 symbol.",
  },
});

const confirmPasswordValidation = (
  requiredMessage = "Confirm Password is required!",
) => ({
  required: requiredMessage,
  validate: (value, fields) =>
    value === fields.newPassword || "Passwords do not match.",
});

const mobileValidation = (requiredMessage = "Mobile No. is required!") => ({
  required: requiredMessage,
  validate: (value) => {
    const mobile = String(value ?? "").trim();
    return (
      (!mobile && !requiredMessage) ||
      MOBILE_REGEX.test(mobile) ||
      "Enter a valid mobile number."
    );
  },
});

const optionalName = {
  validate: (value) =>
    value.trim().length <= 100 || "Use at most 100 characters",
};

const requiredName = {
  validate: (value) =>
    value.trim() ? optionalName.validate(value) : "First name is required.",
};

export {
  validateWebsite,
  emailValidation,
  passwordValidation,
  confirmPasswordValidation,
  mobileValidation,
  optionalName,
  requiredName,
};
