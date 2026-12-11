import { useEffect, useState } from "react";

import { Skeleton } from "antd";

import Badge from "../ui/Badge";

import {
  formatDateInAlphaNumericWithTime,
  parseCalendarDate,
} from "../../utils/dateAndTime";

import useApi from "../../hooks/useApi";
import { useLocation } from "../../context/location/useLocation";

import { recurrenceEndpoints } from "../../services/recurrence.service";

const STATES = {
  calculated: "Scheduled slot",
  generation_pending: "Generation pending",
  draft: "Draft for approval",
  scheduled: "Scheduled for Google",
  queued: "Queued for Google",
  publishing: "Publishing",
  published: "Published",
  needs_attention: "Needs attention",
  missed: "Slot passed",
  retrying: "Publication retrying",
};

const RULE_STATUS = {
  active: { text: "Active", variant: "green" },
  disabled: { text: "Disabled", variant: "gray" },
  expired: { text: "Expired", variant: "gray" },
  needs_dates: { text: "Dates required", variant: "yellow" },
};

export default function UpcomingSchedule({ refreshKey }) {
  const { activeLocation: locationId, timezone } = useLocation();

  const { callApi } = useApi();
  const [result, setResult] = useState(null);

  const current =
    timezone &&
    result?.locationId === locationId &&
    result.timezone === timezone &&
    result.refreshKey === refreshKey
      ? result
      : null;

  const schedule = current?.data;
  const status = RULE_STATUS[schedule?.status];

  useEffect(() => {
    if (!locationId || !timezone) return;

    const controller = new AbortController();
    const { signal } = controller;

    callApi(
      "loadingSchedule",
      () => recurrenceEndpoints.getSchedule({ locationId }, signal),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (signal.aborted) return;

          setResult({ locationId, timezone, refreshKey, data });
        },
        onError: (error) => {
          if (signal.aborted) return;

          setResult({
            locationId,
            timezone,
            refreshKey,
            error: error?.message || "Unable to load the upcoming schedule.",
          });
        },
      },
    );

    return () => controller.abort();
  }, [callApi, locationId, timezone, refreshKey]);

  return (
    <section className="space-y-4 rounded-xl border border-gray-300 p-5 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">Upcoming schedule</h2>

        {status && <Badge {...status} />}
      </div>

      {locationId && timezone && !current && (
        <div role="status" aria-label="Loading schedule">
          <Skeleton active />
        </div>
      )}

      {current?.error && <p role="alert">{current.error}</p>}

      {schedule?.status === "needs_dates" && (
        <p>
          Set start and end dates and save this rule to activate automatic
          generation.
        </p>
      )}

      {schedule?.status === "active" && (
        <>
          <p>
            Today ({timezone}): {schedule.today.scheduledCount} scheduled,{" "}
            {schedule.today.generatedCount} generated
          </p>

          {schedule.nextSlot && (
            <p>
              Next post:{" "}
              {formatDateInAlphaNumericWithTime(
                schedule.nextSlot.plannedFor,
                timezone,
              )}
            </p>
          )}

          {!!schedule.today.slots.length && (
            <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
              {schedule.today.slots.map(({ plannedFor, state }) => (
                <li
                  key={plannedFor}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  <time dateTime={plannedFor}>
                    {formatDateInAlphaNumericWithTime(plannedFor, timezone)}
                  </time>

                  <Badge
                    text={STATES[state] || state}
                    variant={state === "needs_attention" ? "red" : "gray"}
                  />
                </li>
              ))}
            </ul>
          )}

          {!!schedule.upcoming.length && (
            <ul className="space-y-1 text-gray-700">
              {schedule.upcoming.map(({ date, count }) => (
                <li key={date}>
                  {parseCalendarDate(date)?.format("DD MMM, YYYY") || date} ·{" "}
                  {count} {count === 1 ? "post" : "posts"}
                </li>
              ))}
            </ul>
          )}

          {!schedule.nextSlot && <p>No upcoming posting slots.</p>}
        </>
      )}
    </section>
  );
}
