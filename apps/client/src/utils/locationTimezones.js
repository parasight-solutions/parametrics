import fallbackTimezones from "./ianaTimezones.json";

export function isLocationTimezone(value) {
  if (
    typeof value !== "string" ||
    (value !== "UTC" && !/^[A-Za-z][\w+-]*(?:\/[\w+-]+)+$/.test(value))
  )
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const makeOption = (zone) => ({
  value: zone,
  label: zone.includes("_")
    ? `${zone} — ${zone.split("/").at(-1).replaceAll("_", " ")}`
    : zone,
});

const zones = Intl.supportedValuesOf?.("timeZone") ?? fallbackTimezones;
const options = [
  ...new Set(["UTC", "Asia/Kolkata", "Asia/Kathmandu", ...zones]),
]
  .filter(isLocationTimezone)
  .sort()
  .map(makeOption);

export function locationTimezoneOptions(selected) {
  if (
    !isLocationTimezone(selected) ||
    options.some(({ value }) => value === selected)
  )
    return options;
  return [makeOption(selected), ...options];
}
