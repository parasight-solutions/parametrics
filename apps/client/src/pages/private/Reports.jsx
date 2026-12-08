import { lazy, Suspense, useEffect, useRef, useState } from "react";

import dayjs from "dayjs";
import { ChevronDown, Search } from "lucide-react";

import DashboardGraphSkeleton from "../../components/dashboard/DashboardGraphSkeleton";
const DashboardGraphs = lazy(
  () => import("../../components/dashboard/DashboardGraphs"),
);

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomButton from "../../components/ui/CustomButton";
import CustomDatepicker from "../../components/ui/CustomDatepicker";

import {
  formatDateInAlphaNumeric,
  formatDateToISO,
  parseCalendarDate,
} from "../../utils/dateAndTime";

import { reportsEndpoints } from "../../services/reports.service";

import useApi from "../../hooks/useApi";
import useListParams from "../../hooks/useListParams";

import { useLocation } from "../../context/location/useLocation";
import CustomRadioButtons from "../../components/ui/CustomRadioButtons";

const DEFAULT_RANGE = 30;

const RANGE_OPTIONS = [
  { value: 7, label: "7 Days" },
  { value: DEFAULT_RANGE, label: "30 Days" },
  { value: 90, label: "90 Days" },
];

const DATE_FIELDS = [
  "firstStartDate",
  "firstEndDate",
  "secondStartDate",
  "secondEndDate",
];

function rangeError(startDate, endDate, label) {
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);

  if (!start || !end) return `Choose both valid dates for ${label}.`;

  if (end.isBefore(start, "day"))
    return `The end date for ${label} must be on or after its start date.`;

  if (end.isAfter(dayjs.utc(), "day"))
    return `The end date for ${label} cannot be after today (UTC).`;

  if (end.diff(start, "day") >= 366)
    return `${label} can span at most 366 days.`;
  return "";
}

function comparisonError({
  firstStartDate,
  firstEndDate,
  secondStartDate,
  secondEndDate,
}) {
  return (
    rangeError(firstStartDate, firstEndDate, "Range 1") ||
    (secondStartDate || secondEndDate
      ? rangeError(secondStartDate, secondEndDate, "Range 2")
      : "")
  );
}

const Reports = () => {
  const { activeLocation } = useLocation();

  const today = dayjs.utc();
  const { callApi } = useApi();

  const graphRef = useRef();

  const getRangeForStartDate = (days) =>
    formatDateToISO(today.subtract(days - 1, "day"));

  const { params, draftParams, changeDraftParam, applyDraftParams } =
    useListParams(
      {
        firstStartDate: getRangeForStartDate(DEFAULT_RANGE),
        firstEndDate: formatDateToISO(today),
        secondStartDate: "",
        secondEndDate: "",
      },
      {
        syncWithUrl: true,
        urlKeys: DATE_FIELDS,
      },
    );

  const { firstStartDate, firstEndDate, secondStartDate, secondEndDate } =
    draftParams;
  const draftError = comparisonError(draftParams);
  const appliedError = comparisonError(params);

  const [range, setRange] = useState({
    firstRange: DEFAULT_RANGE,
    secondRange: DEFAULT_RANGE,
  });
  const [isComparing, setIsComparing] = useState(false);
  const [details, setDetails] = useState(null);

  const current =
    details?.params === params && details.locationId === activeLocation
      ? details
      : null;
  const detailsLoading = Boolean(activeLocation && !appliedError && !current);
  const { firstRange, secondRange } = current?.data ?? {};
  const skeletonCount = 2;

  const handleRangeSelection = (rangeName, range) => {
    if (!RANGE_OPTIONS.some((option) => option.value === range)) {
      return;
    }

    setRange((prev) => ({ ...prev, [rangeName]: range }));

    if (rangeName === "firstRange") {
      changeDraftParam("firstStartDate", getRangeForStartDate(range));
      changeDraftParam("firstEndDate", formatDateToISO(today));
    }

    if (rangeName === "secondRange") {
      changeDraftParam("secondStartDate", getRangeForStartDate(range));
      changeDraftParam("secondEndDate", formatDateToISO(today));
    }
  };

  useEffect(() => {
    if (!activeLocation || appliedError) return;

    const controller = new AbortController();

    const { firstStartDate, firstEndDate, secondStartDate, secondEndDate } =
      params;
    const request = { params, locationId: activeLocation };

    callApi(
      "detailsLoading",
      () =>
        reportsEndpoints.getComparison(
          {
            locationId: activeLocation,
            firstStartDate,
            firstEndDate,
            ...(secondStartDate && { secondStartDate, secondEndDate }),
          },
          controller.signal,
        ),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (!controller.signal.aborted) setDetails({ ...request, data });
        },
        onError: (error) => {
          if (!controller.signal.aborted) {
            setDetails({
              ...request,
              error: error?.message || "Unable to load the comparison.",
            });
          }
        },
      },
    );
    return () => controller.abort();
  }, [activeLocation, appliedError, callApi, params]);

  return (
    <div className="flex flex-col gap-6 text-sm">
      <PageHeader
        heading="Reports"
        subHeading="View reports for the selected location."
      />

      {/* Filters */}
      <div className="flex flex-col gap-6 rounded-xl border border-gray-300 p-6">
        <div className="grid grid-cols-12 gap-6">
          {isComparing && (
            <p className="-mb-2 col-span-12 font-semibold">Range 1</p>
          )}

          <FormField
            id="firstRange"
            label="Quick Range"
            colSpan="col-span-12 xl:col-span-4"
          >
            <CustomRadioButtons
              id="firstRange"
              value={range?.firstRange}
              options={RANGE_OPTIONS}
              onChange={(value) => handleRangeSelection("firstRange", value)}
            />
          </FormField>

          {/* First Start Date */}
          <FormField
            id="firstStartDate"
            label="From date (UTC)"
            colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
          >
            <CustomDatepicker
              id="firstStartDate"
              max={formatDateToISO(firstEndDate)}
              value={firstStartDate}
              onChange={(event) =>
                changeDraftParam("firstStartDate", event.target.value)
              }
            />
          </FormField>

          {/* First End Date */}
          <FormField
            id="firstEndDate"
            label="To date (UTC)"
            colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
          >
            <CustomDatepicker
              id="firstEndDate"
              min={formatDateToISO(firstStartDate)}
              max={today.format("YYYY-MM-DD")}
              value={firstEndDate}
              onChange={(event) =>
                changeDraftParam("firstEndDate", event.target.value)
              }
            />
          </FormField>
        </div>

        {isComparing && (
          <div className="grid grid-cols-12 gap-6">
            <p className="-mb-2 col-span-12 font-semibold">Range 2</p>

            <FormField
              id="secondRange"
              label="Quick Range"
              colSpan="col-span-12 xl:col-span-4"
            >
              <CustomRadioButtons
                id="secondRange"
                value={range?.secondRange}
                options={RANGE_OPTIONS}
                onChange={(value) => handleRangeSelection("secondRange", value)}
              />
            </FormField>

            {/* Second Start Date */}
            <FormField
              id="secondStartDate"
              label="From date (UTC)"
              colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
            >
              <CustomDatepicker
                id="secondStartDate"
                max={formatDateToISO(secondEndDate)}
                value={secondStartDate}
                onChange={(event) =>
                  changeDraftParam("secondStartDate", event.target.value)
                }
              />
            </FormField>

            {/* Second End Date */}
            <FormField
              id="secondEndDate"
              label="To date (UTC)"
              colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
            >
              <CustomDatepicker
                id="secondEndDate"
                min={formatDateToISO(secondStartDate)}
                max={today.format("YYYY-MM-DD")}
                value={secondEndDate}
                onChange={(event) =>
                  changeDraftParam("secondEndDate", event.target.value)
                }
              />
            </FormField>
          </div>
        )}

        <div className="col-span-2 border-b border-gray-300"></div>

        <p role="alert" className="text-red-700">
          {draftError}
        </p>

        <div className="flex items-center justify-end gap-3">
          <CustomButton
            icon={ChevronDown}
            name="Compare"
            className="justify-self-end"
            onClick={() => setIsComparing((prev) => !prev)}
            loading={detailsLoading}
            disabled={!activeLocation || Boolean(draftError)}
          />

          <CustomButton
            icon={Search}
            name="Search"
            className="justify-self-end"
            onClick={() => applyDraftParams(DATE_FIELDS)}
            loading={detailsLoading}
            disabled={!activeLocation || Boolean(draftError)}
          />
        </div>
      </div>

      {activeLocation ? (
        <>
          {current?.error && <p role="alert">{current.error}</p>}

          {/* Graph */}
          <div ref={graphRef} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {detailsLoading ? (
              <DashboardGraphSkeleton count={skeletonCount} />
            ) : (
              <Suspense
                fallback={<DashboardGraphSkeleton count={skeletonCount} />}
              >
                {[
                  ["Range 1", firstRange],
                  ["Range 2", secondRange],
                ].map(
                  ([label, range]) =>
                    range && (
                      <section key={label} className="flex flex-col gap-6">
                        <header>
                          <h2 className="text-base font-semibold">{label}</h2>
                          <p className="mt-1 text-gray-600">
                            {formatDateInAlphaNumeric(range.start)} to{" "}
                            {formatDateInAlphaNumeric(range.end)} (UTC)
                          </p>
                        </header>

                        {range.metrics?.map((metrics, idx) => (
                          <DashboardGraphs
                            key={metrics?.metric || idx}
                            metrics={metrics}
                            idx={idx}
                          />
                        ))}
                      </section>
                    ),
                )}
              </Suspense>
            )}
          </div>
        </>
      ) : (
        <p>Select a location to compare performance.</p>
      )}
    </div>
  );
};

export default Reports;
