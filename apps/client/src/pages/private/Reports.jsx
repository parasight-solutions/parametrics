import { lazy, Suspense, useEffect, useRef, useState } from "react";

import dayjs from "dayjs";
import {
  ChartColumn,
  Download,
  Eye,
  ListFilter,
  Scale,
  Table,
  X,
} from "lucide-react";
import { Empty, Popover } from "antd";

import MetricGraphSkeleton from "../../components/dashboard/MetricGraphSkeleton";
const MetricGraph = lazy(
  () => import("../../components/dashboard/MetricGraph"),
);

import DataTable from "../../components/DataTable";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import LocationTimezoneGate from "../../components/LocationTimezoneGate";
import CustomButton from "../../components/ui/CustomButton";
import ActionButton from "../../components/ui/ActionButton";
import CustomDatepicker from "../../components/ui/CustomDatepicker";
import CustomRadioButtons from "../../components/ui/CustomRadioButtons";

import {
  formatDateInAlphaNumeric,
  formatDateToISO,
  parseCalendarDate,
} from "../../utils/dateAndTime";
import { formatDailyPoints } from "../../utils/formatDailyPoints";

import { reportsEndpoints } from "../../services/reports.service";

import useApi from "../../hooks/useApi";
import useListParams from "../../hooks/useListParams";

import { useLocation } from "../../context/location/useLocation";
import { useNotify } from "../../context/notification/useNotify";

import pdfLogo from "../../assets/pdf.svg";
import imageLogo from "../../assets/image-logo.png";
import excelLogo from "../../assets/microsoft-excel.svg";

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

const VISUAL_EXPORT_OPTIONS = [
  { type: "SVG", icon: imageLogo },
  { type: "PNG", icon: imageLogo },
  { type: "PDF", icon: pdfLogo },
];

function rangeError(startDate, endDate, label, today) {
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);

  if (!start || !end) return `Choose both valid dates for ${label}.`;

  if (end.isBefore(start, "day"))
    return `The end date for ${label} must be on or after its start date.`;

  if (endDate > today)
    return `The end date for ${label} cannot be after today in the location timezone.`;

  if (end.diff(start, "day") >= 366)
    return `${label} can span at most 366 days.`;
  return "";
}

function comparisonError({
  firstStartDate,
  firstEndDate,
  secondStartDate,
  secondEndDate,
}, today) {
  const firstError = rangeError(firstStartDate, firstEndDate, "Range 1", today);
  if (firstError || (!secondStartDate && !secondEndDate)) return firstError;

  const secondError = rangeError(secondStartDate, secondEndDate, "Range 2", today);
  if (secondError) return secondError;
  return secondEndDate >= firstStartDate
    ? "Range 2 must end before Range 1 starts."
    : "";
}

function rangeDays(startDate, endDate) {
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);
  return start && end && !end.isBefore(start, "day")
    ? end.diff(start, "day") + 1
    : null;
}

function presetValue(startDate, endDate, presetEndDate) {
  if (endDate !== presetEndDate) return "";
  const days = rangeDays(startDate, endDate);
  return RANGE_OPTIONS.some(({ value }) => value === days) ? days : "";
}

const Reports = ({ timezone }) => {
  const { activeLocation } = useLocation();
  const { notify } = useNotify();

  const today = dayjs().tz(timezone);
  const { callApi } = useApi();

  const graphRef = useRef();
  const dailyPointsDialogRef = useRef(null);

  const getRangeForStartDate = (days, end = today) =>
    end.subtract(days - 1, "day").format("YYYY-MM-DD");

  const { params, draftParams, changeDraftParam, applyDraftParams } =
    useListParams(
      {
        firstStartDate: getRangeForStartDate(DEFAULT_RANGE),
        firstEndDate: today.format("YYYY-MM-DD"),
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

  const [view, setView] = useState("graph");
  const [isComparing, setIsComparing] = useState(() =>
    Boolean(secondStartDate || secondEndDate),
  );
  const draftError =
    comparisonError(draftParams, today.format("YYYY-MM-DD")) ||
    (isComparing && !secondStartDate && !secondEndDate
      ? "Choose both valid dates for Range 2."
      : "");
  const appliedError = comparisonError(params, today.format("YYYY-MM-DD"));

  const [details, setDetails] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [dailyPoints, setDailyPoints] = useState(null);

  const current =
    details?.params === params && details.locationId === activeLocation
      ? details
      : null;
  const detailsLoading = Boolean(activeLocation && !appliedError && !current);
  const { location, firstRange, secondRange } = current?.data ?? {};
  const visibleSecondRange = isComparing ? secondRange : null;
  const canExport = !exporting && Boolean(firstRange?.metrics?.length);
  const exportOptions = [
    { type: visibleSecondRange ? "Excel" : "CSV", icon: excelLogo },
    ...VISUAL_EXPORT_OPTIONS,
  ];
  const skeletonCount = 2;

  const latestSecondEnd = parseCalendarDate(firstStartDate)
    ?.subtract(1, "day")
    .format("YYYY-MM-DD");

  const isGraph = view === "graph";
  const isTable = view === "table";

  const openDailyPoints = (label, range) => {
    const [headings, ...rows] = formatDailyPoints(range.metrics);
    setDailyPoints({ label, headings, rows });
    dailyPointsDialogRef.current.showModal();
  };

  const setSecondRange = (firstStart, days) => {
    const start = parseCalendarDate(firstStart);
    if (!start) return;
    const end = start.subtract(1, "day");
    changeDraftParam("secondStartDate", getRangeForStartDate(days, end));
    changeDraftParam("secondEndDate", end.format("YYYY-MM-DD"));
  };

  const setFirstStart = (value) => {
    changeDraftParam("firstStartDate", value);
    if (isComparing) {
      setSecondRange(
        value,
        rangeDays(secondStartDate, secondEndDate) ?? DEFAULT_RANGE,
      );
    }
  };

  const toggleComparison = () => {
    if (isComparing) {
      changeDraftParam("secondStartDate", "");
      changeDraftParam("secondEndDate", "");
    } else {
      setSecondRange(
        firstStartDate,
        rangeDays(firstStartDate, firstEndDate) ?? DEFAULT_RANGE,
      );
    }
    setIsComparing(!isComparing);
  };

  const tableHeading = [{ label: "Metrics" }, { label: "Total" }];

  const tableBody = (metrics) => {
    return metrics?.map((item) => {
      const { metric, total } = item || {};

      return {
        cells: [
          <div className="max-w-120 text-wrap line-clamp-6 truncate">
            {metric}
          </div>,
          <div className="max-w-120 text-wrap line-clamp-6 truncate">
            {total}
          </div>,
        ],
      };
    });
  };

  const handleExport = async (type) => {
    if (!canExport) return;
    setExporting(true);

    const rangeName = ({ start, end }) => `${start} to ${end}`;
    const fileName = visibleSecondRange
      ? `ParaMetrics Reports - ${rangeName(firstRange)} vs ${rangeName(visibleSecondRange)}`
      : `ParaMetrics Reports - ${rangeName(firstRange)}`;

    try {
      const {
        exportToPDF,
        exportToCSV,
        exportToImage,
        formatReportRange,
        exportReportComparison,
      } = await import("../../utils/exportData");

      switch (type) {
        case "CSV":
          exportToCSV(
            formatReportRange(
              location,
              firstRange,
              "ParaMetrics Reports Export",
            ),
            fileName,
          );
          break;

        case "Excel":
          exportReportComparison(
            { location, firstRange, secondRange: visibleSecondRange },
            fileName,
          );
          break;

        case "SVG":
        case "PNG":
          await exportToImage(graphRef, fileName, type.toLowerCase());
          break;

        case "PDF":
          await exportToPDF(graphRef, fileName);
          break;
      }
    } catch {
      notify.msgError(`Could not export the report as ${type}.`);
    } finally {
      setExporting(false);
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
      <div className="p-5 flex flex-col gap-5 rounded-xl border border-gray-300">
        {/* Range 1 */}
        <div className="grid grid-cols-12 gap-5">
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
              value={presetValue(
                firstStartDate,
                firstEndDate,
                today.format("YYYY-MM-DD"),
              )}
              options={RANGE_OPTIONS}
              onChange={(days) => {
                setFirstStart(getRangeForStartDate(days));
                changeDraftParam("firstEndDate", today.format("YYYY-MM-DD"));
              }}
            />
          </FormField>

          {/* First Start Date */}
          <FormField
            id="firstStartDate"
            label={`From date (${timezone})`}
            colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
          >
            <CustomDatepicker
              id="firstStartDate"
              max={formatDateToISO(firstEndDate)}
              value={firstStartDate}
              onChange={(event) => setFirstStart(event.target.value)}
            />
          </FormField>

          {/* First End Date */}
          <FormField
            id="firstEndDate"
            label={`To date (${timezone})`}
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

        {/* Range 2 */}
        {isComparing && (
          <div className="grid grid-cols-12 gap-5">
            <p className="-mb-2 col-span-12 font-semibold">Range 2</p>

            <FormField
              id="secondRange"
              label="Quick Range"
              colSpan="col-span-12 xl:col-span-4"
            >
              <CustomRadioButtons
                id="secondRange"
                value={presetValue(
                  secondStartDate,
                  secondEndDate,
                  latestSecondEnd,
                )}
                options={RANGE_OPTIONS}
                disabled={!latestSecondEnd}
                onChange={(days) => setSecondRange(firstStartDate, days)}
              />
            </FormField>

            {/* Second Start Date */}
            <FormField
              id="secondStartDate"
              label={`From date (${timezone})`}
              colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
            >
              <CustomDatepicker
                id="secondStartDate"
                max={secondEndDate || latestSecondEnd}
                value={secondStartDate}
                onChange={(event) =>
                  changeDraftParam("secondStartDate", event.target.value)
                }
              />
            </FormField>

            {/* Second End Date */}
            <FormField
              id="secondEndDate"
              label={`To date (${timezone})`}
              colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
            >
              <CustomDatepicker
                id="secondEndDate"
                min={formatDateToISO(secondStartDate)}
                max={latestSecondEnd}
                value={secondEndDate}
                onChange={(event) =>
                  changeDraftParam("secondEndDate", event.target.value)
                }
              />
            </FormField>
          </div>
        )}

        <div className="col-span-2 border-b border-gray-300"></div>

        {draftError && (
          <p role="alert" className="text-red-700">
            {draftError}
          </p>
        )}

        {/* Action Buttons */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-5">
          <div className="flex items-center justify-start gap-3">
            <CustomButton
              name="Graph"
              icon={ChartColumn}
              variant={isGraph ? "purple" : "purple_white"}
              className="justify-self-end"
              onClick={() => setView("graph")}
              loading={detailsLoading}
              disabled={!activeLocation || exporting}
            />

            <CustomButton
              name="Table"
              icon={Table}
              variant={isTable ? "purple" : "purple_white"}
              className="justify-self-end"
              onClick={() => setView("table")}
              loading={detailsLoading}
              disabled={!activeLocation || Boolean(draftError) || exporting}
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <CustomButton
              name={isComparing ? "Exit comparison" : "Compare"}
              icon={isComparing ? X : Scale}
              variant="purple_white"
              className="justify-self-end"
              onClick={toggleComparison}
              loading={detailsLoading}
              disabled={!activeLocation || exporting}
            />

            <CustomButton
              icon={ListFilter}
              name="Apply Filter"
              className="justify-self-end"
              onClick={() => applyDraftParams(DATE_FIELDS)}
              loading={detailsLoading}
              disabled={!activeLocation || Boolean(draftError) || exporting}
            />

            <Popover
              content={
                <div className="p-2 w-37.5 flex flex-col gap-1">
                  {exportOptions.map(({ type, icon }) => (
                    <button
                      key={type}
                      type="button"
                      disabled={!canExport}
                      onClick={() => handleExport(type)}
                      className="px-3 py-1.5 flex items-center gap-1.5 font-medium text-left text-sm bg-gray-100 hover:bg-gray-200 rounded cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <img src={icon} alt="" className="size-4.5" /> {type}
                    </button>
                  ))}
                </div>
              }
              styles={{ container: { padding: 0 } }}
              trigger="click"
            >
              <CustomButton
                type="button"
                name="Export"
                icon={Download}
                loading={exporting}
                disabled={!canExport}
              />
            </Popover>
          </div>
        </div>
      </div>

      {activeLocation ? (
        <>
          {current?.error && <p role="alert">{current.error}</p>}

          {/* Graph */}
          <div ref={graphRef} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {[
              ["Range 1", firstRange],
              ["Range 2", visibleSecondRange],
            ].map(([label, range]) => {
              const { start, end } = range || {};
              const isCompareActive = !isComparing && label === "Range 2";

              if (isCompareActive) return;

              return (
                <section
                  key={label}
                  className={`${isComparing ? "flex flex-col" : "col-span-2 grid grid-cols-1 lg:grid-cols-2"} gap-6`}
                >
                  <header className="lg:col-span-2 mr-3 flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold">{label}</h2>
                      <p className="mt-1 text-gray-600">
                        {range ? (
                          <>
                            {formatDateInAlphaNumeric(start)} to{" "}
                            {formatDateInAlphaNumeric(end)} ({timezone})
                          </>
                        ) : (
                          "Select a range to compare"
                        )}
                      </p>
                    </div>

                    {isTable && (
                      <ActionButton
                        type="button"
                        title="View daily points"
                        aria-label={`View daily points for ${label}`}
                        aria-haspopup="dialog"
                        icon={Eye}
                        variant="yellow"
                        disabled={!range}
                        onClick={() => openDailyPoints(label, range)}
                      />
                    )}
                  </header>

                  {isGraph &&
                    (detailsLoading ? (
                      <MetricGraphSkeleton count={skeletonCount} />
                    ) : (
                      <Suspense
                        fallback={<MetricGraphSkeleton count={skeletonCount} />}
                      >
                        {range ? (
                          range?.metrics?.map((metrics, idx) => (
                            <MetricGraph
                              key={metrics?.metric || idx}
                              metrics={metrics}
                              idx={idx}
                            />
                          ))
                        ) : (
                          <Empty />
                        )}
                      </Suspense>
                    ))}

                  {isTable && (
                    <div className="lg:col-span-2 w-full">
                      <DataTable
                        tableHeading={tableHeading}
                        tableBody={tableBody(range?.metrics)}
                      />
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      ) : (
        <p>Select a location to compare performance.</p>
      )}

      <dialog
        ref={dailyPointsDialogRef}
        aria-labelledby="report-daily-points-title"
        className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-xl border border-gray-300 bg-white p-4 text-gray-900 backdrop:bg-black/40 sm:p-6"
        onClose={() => setDailyPoints(null)}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="report-daily-points-title" className="text-lg font-semibold">
            {dailyPoints?.label} daily points
          </h2>
          <CustomButton
            type="button"
            name="Close"
            variant="white"
            onClick={() => dailyPointsDialogRef.current.close()}
          />
        </div>
        {dailyPoints && (
          <DataTable
            tableHeading={dailyPoints.headings.map((label) => ({ label }))}
            tableBody={dailyPoints.rows.map((cells) => ({ cells }))}
          />
        )}
      </dialog>
    </div>
  );
};

export default function LocationReports() {
  return (
    <LocationTimezoneGate>
      {(timezone, id) => <Reports key={`${id}:${timezone}`} timezone={timezone} />}
    </LocationTimezoneGate>
  );
}
