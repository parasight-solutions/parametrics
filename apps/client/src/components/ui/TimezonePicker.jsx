import { Select } from "antd";
import fallbackTimezones from "../../utils/ianaTimezones.json";

function validTimezone(value) {
  if (typeof value !== "string" || (value !== "UTC" && !/^[A-Za-z][\w+-]*(?:\/[\w+-]+)+$/.test(value))) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const timezones = ["UTC", "Asia/Kolkata", "Asia/Kathmandu", ...(Intl.supportedValuesOf?.("timeZone") ?? fallbackTimezones)];
const availableZones = [...new Set(timezones)].filter(validTimezone).sort();

export default function TimezonePicker({ value, ...props }) {
  const selected = validTimezone(value) ? value : undefined;
  const zones = selected && !availableZones.includes(selected)
    ? [...availableZones, selected].sort() : availableZones;
  return (
    <Select
      {...props}
      aria-label="Location timezone"
      value={selected}
      placeholder="Search for a timezone"
      className="w-full"
      virtual={false}
      showSearch={{ optionFilterProp: "label" }}
      options={zones.map((zone) => ({
        value: zone,
        label: zone.includes("_") ? `${zone} — ${zone.split("/").at(-1).replaceAll("_", " ")}` : zone,
      }))}
    />
  );
}
