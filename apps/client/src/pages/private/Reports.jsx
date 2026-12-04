import { useEffect, useState } from "react";

import dayjs from "dayjs";
import { Empty, Skeleton } from "antd";
import { RefreshCcw } from "lucide-react";

import ReportCard from "../../components/ReportCard";
import FormField from "../../components/ui/FormField";
import Pagination from "../../components/ui/Pagination";
import PageHeader from "../../components/ui/PageHeader";
import CustomButton from "../../components/ui/CustomButton";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomDatepicker from "../../components/ui/CustomDatepicker";

import { formatDateToISO, parseCalendarDate } from "../../utils/dateAndTime";

import { reportsEndpoints } from "../../services/reports.service";

import useApi from "../../hooks/useApi";
import useListParams from "../../hooks/useListParams";

import { useLocation } from "../../context/location/useLocation";

const DEFAULT_PARAMS = {
  status: "all",
  dateFrom: "",
  dateTo: "",
  page: 1,
  perPage: 5,
};

const STATUS_OPTIONS = [
  { label: "All", value: "all" },
  { label: "Pending", value: "pending" },
  { label: "Running", value: "running" },
  { label: "Succeeded", value: "succeeded" },
  { label: "Failed", value: "failed" },
];

const PAGE_SIZE_OPTIONS = [5, 10, 25, 50, 100].map((size) => ({
  label: String(size),
  value: size,
}));

const Reports = () => {
  const { activeLocation } = useLocation();

  const { callApi } = useApi();

  const today = dayjs();

  const { params, changeParams } = useListParams(DEFAULT_PARAMS);

  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);

  const current =
    result?.params === params && result.revision === revision ? result : null;
  const runs = current?.data?.report_runs;
  const pagination = current?.data?.pagination;

  const { dateFrom, dateTo } = params;
  const start = parseCalendarDate(dateFrom);
  const end = parseCalendarDate(dateTo);
  const invalidDates = Boolean(
    (dateFrom && !start) ||
      (dateTo && !end) ||
      (start && end && end.isBefore(start, "day")),
  );

  useEffect(() => {
    if (!activeLocation || invalidDates) return;
    const controller = new AbortController();

    callApi(
      "loadingHistory",
      () =>
        reportsEndpoints.getHistory(
          {
            ...params,
            locationId: activeLocation,
            status: params.status === "all" ? undefined : params?.status,
            dateFrom: params.dateFrom || undefined,
            dateTo: params.dateTo || undefined,
          },
          controller.signal,
        ),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (controller.signal.aborted) return;

          const lastPage = Math.max(
            1,
            data.pagination?.totalPages ?? params.page,
          );

          if (params.page > lastPage) {
            changeParams("page", lastPage);
            return;
          }

          setResult({ params, revision, data });
        },
        onError: (error) => {
          if (!controller.signal.aborted) {
            setResult({
              params,
              revision,
              error: error.message || "Unable to load report history.",
            });
          }
        },
      },
    );

    return () => controller.abort();
  }, [callApi, changeParams, activeLocation, invalidDates, params, revision]);

  const refreshReports = () => {
    setRevision((current) => current + 1);
  };

  return (
    <div className="flex flex-col gap-6 text-sm">
      <PageHeader
        heading="Reports"
        subHeading="View reports for the selected location."
      >
        {activeLocation && (
          <CustomButton
            icon={RefreshCcw}
            name="Refresh"
            variant="purple_white"
            onClick={refreshReports}
            disabled={!current}
          />
        )}
      </PageHeader>

      {/* Filters */}
      <div className="grid grid-cols-12 gap-6 rounded-xl border border-gray-300 p-6">
        <FormField
          id="report-status"
          label="Status"
          colSpan="col-span-12 sm:col-span-6 lg:col-span-3"
        >
          <CustomSelect
            id="report-status"
            value={params.status}
            options={STATUS_OPTIONS}
            required
            onChange={(status) => changeParams("status", status)}
          />
        </FormField>

        <FormField
          id="report-date-from"
          label="From date (UTC)"
          colSpan="col-span-12 sm:col-span-6 lg:col-span-3"
        >
          <CustomDatepicker
            id="report-date-from"
            max={dateTo || undefined}
            value={params?.dateFrom}
            onChange={(event) => changeParams("dateFrom", event.target.value)}
          />
        </FormField>

        <FormField
          id="report-date-to"
          label="To date (UTC)"
          colSpan="col-span-12 sm:col-span-6 lg:col-span-3"
        >
          <CustomDatepicker
            id="report-date-to"
            min={dateFrom || undefined}
            max={formatDateToISO(today)}
            value={params?.dateTo}
            onChange={(event) => changeParams("dateTo", event.target.value)}
          />
        </FormField>

        <FormField
          id="report-page-size"
          label="Reports per page"
          colSpan="col-span-12 sm:col-span-6 lg:col-span-3"
        >
          <CustomSelect
            id="report-page-size"
            value={params.perPage}
            options={PAGE_SIZE_OPTIONS}
            required
            onChange={(perPage) => changeParams("perPage", Number(perPage))}
          />
        </FormField>

        {invalidDates && (
          <p role="alert" className="col-span-12 text-red-700">
            {start && end
              ? "From date must be on or before To date."
              : "Choose valid report dates."}
          </p>
        )}
      </div>

      {activeLocation ? (
        <>
          {current?.error && <p role="alert">{current.error}</p>}

          {!current && !invalidDates && (
            <div role="status" aria-label="Loading report history">
              <Skeleton active />
            </div>
          )}

          {runs?.length === 0 && (
            <Empty description="No reports for the selected filters." />
          )}

          <div className="flex flex-col gap-3">
            {runs?.map((run) => (
              <ReportCard key={run.id} run={run} />
            ))}
          </div>

          <Pagination
            currentPage={params.page}
            totalPages={pagination?.totalPages ?? 0}
            onPageChange={(page) => {
              if (page !== params.page) changeParams("page", page);
            }}
          />
        </>
      ) : (
        <p>Select a location to view report history.</p>
      )}
    </div>
  );
};

export default Reports;
