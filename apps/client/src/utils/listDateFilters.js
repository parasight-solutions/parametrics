import { parseCalendarDate } from "./dateAndTime";
import { isLocationTimezone } from "./locationTimezones";

export function listDateRangeError(
  { startDate, endDate },
  locationId,
  timezone,
) {
  if (startDate && !parseCalendarDate(startDate))
    return "Start date must be a valid calendar date.";
  if (endDate && !parseCalendarDate(endDate))
    return "End date must be a valid calendar date.";
  if (startDate && endDate && startDate > endDate)
    return "Start date must be on or before end date.";
  if (
    (startDate || endDate) &&
    locationId &&
    locationId !== "all" &&
    !isLocationTimezone(timezone)
  ) {
    return "A location timezone is required to filter by date.";
  }
  return "";
}
