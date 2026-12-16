import { lazy, Suspense, useEffect, useRef, useState } from "react";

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

import DataTable from "../../components/ui/DataTable";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomButton from "../../components/ui/CustomButton";
import ActionButton from "../../components/ui/ActionButton";
import CustomDatepicker from "../../components/ui/CustomDatepicker";
import CustomRadioButtons from "../../components/ui/CustomRadioButtons";

import {
  formatDateInAlphaNumeric,
  calendarRangeStart,
  locationCalendarToday,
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

function comparisonError(
  { firstStartDate, firstEndDate, secondStartDate, secondEndDate },
  today,
) {
  const firstError = rangeError(firstStartDate, firstEndDate, "Range 1", today);
  if (firstError || (!secondStartDate && !secondEndDate)) return firstError;

  const secondError = rangeError(
    secondStartDate,
    secondEndDate,
    "Range 2",
    today,
  );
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

const Reports = () => {
  const { activeLocation, timezone } = useLocation();
  const { notify } = useNotify();

  const today = locationCalendarToday(timezone);
  const ready = Boolean(activeLocation && timezone);
  const { callApi } = useApi();

  const graphRef = useRef();
  const dailyPointsDialogRef = useRef(null);

  const { params, draftParams, changeDraftParam, applyDraftParams } =
    useListParams(
      {
        firstStartDate: undefined,
        firstEndDate: undefined,
        secondStartDate: "",
        secondEndDate: "",
      },
      {
        syncWithUrl: true,
        urlKeys: DATE_FIELDS,
      },
    );

  const defaultStart = calendarRangeStart(today, DEFAULT_RANGE);
  const firstStartDate = ready
    ? (draftParams.firstStartDate ?? defaultStart)
    : "";
  const firstEndDate = ready ? (draftParams.firstEndDate ?? today) : "";
  const { secondStartDate, secondEndDate } = draftParams;
  const appliedStart = params.firstStartDate ?? defaultStart;
  const appliedEnd = params.firstEndDate ?? today;

  const [view, setView] = useState("graph");
  const [isComparing, setIsComparing] = useState(() =>
    Boolean(secondStartDate || secondEndDate),
  );
  const draftError =
    ready &&
    (comparisonError(
      { firstStartDate, firstEndDate, secondStartDate, secondEndDate },
      today,
    ) ||
      (isComparing && !secondStartDate && !secondEndDate
        ? "Choose both valid dates for Range 2."
        : ""));
  const appliedError =
    ready &&
    comparisonError(
      { ...params, firstStartDate: appliedStart, firstEndDate: appliedEnd },
      today,
    );
  const requestKey =
    ready && !appliedError
      ? JSON.stringify([
          activeLocation,
          timezone,
          appliedStart,
          appliedEnd,
          params.secondStartDate,
          params.secondEndDate,
        ])
      : null;

  const [details, setDetails] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [dailyPoints, setDailyPoints] = useState(null);

  const current = requestKey && details?.key === requestKey ? details : null;
  const detailsLoading = Boolean(requestKey && !current);
  const visibleDailyPoints =
    dailyPoints?.key === requestKey ? dailyPoints : null;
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
    setDailyPoints({ key: requestKey, label, headings, rows });
    dailyPointsDialogRef.current.showModal();
  };

  const setSecondRange = (firstStart, days) => {
    const start = parseCalendarDate(firstStart);
    if (!start) return;
    const end = start.subtract(1, "day").format("YYYY-MM-DD");
    changeDraftParam("secondStartDate", calendarRangeStart(end, days));
    changeDraftParam("secondEndDate", end);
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
    if (!requestKey) return;

    const controller = new AbortController();

    const { secondStartDate, secondEndDate } = params;

    callApi(
      "detailsLoading",
      () =>
        reportsEndpoints.getComparison(
          {
            locationId: activeLocation,
            firstStartDate: appliedStart,
            firstEndDate: appliedEnd,
            ...(secondStartDate && { secondStartDate, secondEndDate }),
          },
          controller.signal,
        ),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (controller.signal.aborted) return;

          setDetails({ key: requestKey, data });
        },
        onError: (error) => {
          if (controller.signal.aborted) return;

          setDetails({
            key: requestKey,
            error: error?.message || "Unable to load the comparison.",
          });
        },
      },
    );
    return () => controller.abort();
  }, [activeLocation, appliedStart, appliedEnd, callApi, params, requestKey]);

  useEffect(() => {
    if (!visibleDailyPoints && dailyPointsDialogRef.current?.open)
      dailyPointsDialogRef.current.close();
  }, [visibleDailyPoints]);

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
              value={presetValue(firstStartDate, firstEndDate, today)}
              options={RANGE_OPTIONS}
              disabled={!ready}
              onChange={(days) => {
                setFirstStart(calendarRangeStart(today, days));
                changeDraftParam("firstEndDate", today);
              }}
            />
          </FormField>

          {/* First Start Date */}
          <FormField
            id="firstStartDate"
            label={timezone ? `From date (${timezone})` : "From date"}
            colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
          >
            <CustomDatepicker
              id="firstStartDate"
              max={firstEndDate > today ? today : firstEndDate || today}
              value={firstStartDate}
              disabled={!ready}
              onChange={(event) => setFirstStart(event.target.value)}
            />
          </FormField>

          {/* First End Date */}
          <FormField
            id="firstEndDate"
            label={timezone ? `To date (${timezone})` : "To date"}
            colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
          >
            <CustomDatepicker
              id="firstEndDate"
              min={firstStartDate}
              max={today}
              value={firstEndDate}
              disabled={!ready}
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
                disabled={!ready || !latestSecondEnd}
                onChange={(days) => setSecondRange(firstStartDate, days)}
              />
            </FormField>

            {/* Second Start Date */}
            <FormField
              id="secondStartDate"
              label={timezone ? `From date (${timezone})` : "From date"}
              colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
            >
              <CustomDatepicker
                id="secondStartDate"
                max={secondEndDate || latestSecondEnd}
                value={secondStartDate}
                disabled={!ready}
                onChange={(event) =>
                  changeDraftParam("secondStartDate", event.target.value)
                }
              />
            </FormField>

            {/* Second End Date */}
            <FormField
              id="secondEndDate"
              label={timezone ? `To date (${timezone})` : "To date"}
              colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
            >
              <CustomDatepicker
                id="secondEndDate"
                min={secondStartDate}
                max={latestSecondEnd}
                value={secondEndDate}
                disabled={!ready}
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
        <div className="flex items-end lg:items-center justify-between gap-5">
          {/* Graph & Table Tabs */}
          <div className="flex flex-col lg:flex-row items-center justify-start gap-3">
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

          {/* Compare, Search & Apply filter */}
          <div className="flex flex-col lg:flex-row items-end lg:items-center justify-end gap-3">
            <CustomButton
              name={isComparing ? "Exit comparison" : "Compare"}
              icon={isComparing ? X : Scale}
              variant="purple_white"
              className="justify-self-end"
              onClick={toggleComparison}
              loading={detailsLoading}
              disabled={!ready || exporting}
            />

            <CustomButton
              icon={ListFilter}
              name="Apply Filter"
              className="justify-self-end"
              onClick={() => applyDraftParams(DATE_FIELDS)}
              loading={detailsLoading}
              disabled={!ready || Boolean(draftError) || exporting}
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

      {ready && (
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
      )}

      <dialog
        ref={dailyPointsDialogRef}
        aria-labelledby="report-daily-points-title"
        className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-xl border border-gray-300 bg-white p-4 text-gray-900 backdrop:bg-black/40 sm:p-6"
        onClose={() => setDailyPoints(null)}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="report-daily-points-title" className="text-lg font-semibold">
            {visibleDailyPoints?.label} daily points
          </h2>
          <CustomButton
            type="button"
            name="Close"
            variant="white"
            onClick={() => dailyPointsDialogRef.current.close()}
          />
        </div>
        {visibleDailyPoints && (
          <DataTable
            tableHeading={visibleDailyPoints.headings.map((label) => ({
              label,
            }))}
            tableBody={visibleDailyPoints.rows.map((cells) => ({ cells }))}
          />
        )}
      </dialog>
    </div>
  );
};

export default Reports;
