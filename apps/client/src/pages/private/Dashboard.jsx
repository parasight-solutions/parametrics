import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import dayjs from "dayjs";
import { Download, RefreshCcw } from "lucide-react";
import { Popover } from "antd";

import DashboardGraphSkeleton from "../../components/dashboard/DashboardGraphSkeleton";
const DashboardGraphs = lazy(() => import("../../components/dashboard/DashboardGraphs"));

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomButton from "../../components/ui/CustomButton";
import CustomDatepicker from "../../components/ui/CustomDatepicker";
import CustomRadioButtons from "../../components/ui/CustomRadioButtons";

import {
  formatDateToISO,
  formatDateInAlphaNumericWithTime,
} from "../../utils/dateAndTime";

import { integrationsEndpoints } from "../../services/integrations.service";

import useApi from "../../hooks/useApi";
import useListParams from "../../hooks/useListParams";

import { useLocation } from "../../context/location/useLocation";

import pdfLogo from "../../assets/pdf.svg";
import imageLogo from "../../assets/image-logo.png";
import excelLogo from "../../assets/microsoft-excel.svg";

const DEFAULT_RANGE = 30;

const RANGE_OPTIONS = [
  { value: 7, label: "7 Days" },
  { value: DEFAULT_RANGE, label: "30 Days" },
  { value: 90, label: "90 Days" },
];

const EXPORT_OPTIONS = [
  { type: "CSV", icon: excelLogo },
  { type: "SVG", icon: imageLogo },
  { type: "PNG", icon: imageLogo },
  { type: "PDF", icon: pdfLogo },
];

const formatDashboardCSV = (details) => {
  const { location, range, metrics = [] } = details;

  const rows = [
    ["ParaMetrics Dashboard Export"],
    ["Location ID", location?.id ?? ""],
    ["Range Start", range?.start ?? ""],
    ["Range End", range?.end ?? ""],
    ["Days", range?.days ?? ""],
    [],
    ["Totals"],
    ["Metric", "Total"],
  ];

  metrics.forEach(({ metric, total }) => {
    rows.push([metric, total ?? 0]);
  });

  rows.push([]);
  rows.push(["Daily Points"]);

  const metricNames = metrics.map(({ metric }) => metric);

  rows.push(["Date", ...metricNames]);

  const dailyData = new Map();

  metrics.forEach(({ metric, points = [] }) => {
    points.forEach(({ date, value }) => {
      if (!dailyData.has(date)) {
        dailyData.set(date, {});
      }

      dailyData.get(date)[metric] = value ?? 0;
    });
  });

  [...dailyData.keys()].sort().forEach((date) => {
    const values = dailyData.get(date);

    rows.push([date, ...metricNames.map((metric) => values[metric] ?? 0)]);
  });

  return rows;
};

const Dashboard = () => {
  const { activeLocation } = useLocation();
  const { loading, callApi } = useApi();

  const today = dayjs();
  const detailsLoading = loading?.detailsLoading;

  const graphRef = useRef();

  const [details, setDetails] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const metrics = details?.metrics ?? [];
  const skeletonCount = metrics?.length || 2;

  const getRangeForStartDate = (days) =>
    formatDateToISO(today.subtract(days - 1, "day"));

  const [range, setRange] = useState(DEFAULT_RANGE);
  const { params, getParams, changeParams } = useListParams(
    {
      startDate: getRangeForStartDate(DEFAULT_RANGE),
      endDate: formatDateToISO(today),
    },
    { syncWithUrl: true, urlKeys: ["startDate", "endDate"] },
  );

  const graphName = `Parametrics Dashboard metrics form ${params.startDate} to ${params.endDate} on ${formatDateInAlphaNumericWithTime(lastUpdated)}`;

  const handleRangeSelection = (range) => {
    if (!RANGE_OPTIONS.some((option) => option.value === range)) {
      return;
    }

    setRange(range);
    changeParams("startDate", getRangeForStartDate(range));
    changeParams("endDate", formatDateToISO(today));
  };

  const fetchPerformanceSeries = useCallback(() => {
    if (!activeLocation) return;

    const apiParams = {
      locationId: activeLocation,
      ...getParams(),
    };

    callApi(
      "detailsLoading",
      () => integrationsEndpoints.getPerformanceSeries(apiParams),
      {
        onSuccess: ({ data }) => {
          setDetails(data);
          setLastUpdated(dayjs());
        },
      },
    );
  }, [callApi, activeLocation, getParams, setDetails, setLastUpdated]);

  const handleExport = async (type) => {
    if (detailsLoading || !details?.metrics?.length) return;

    try {
      const { exportToPDF, exportToCSV, exportToImage } =
        await import("../../utils/exportData");

      switch (type) {
        case "CSV": {
          const csvData = formatDashboardCSV(details);
          exportToCSV(csvData, graphName);
          break;
        }

        case "SVG":
        case "PNG": {
          await exportToImage(graphRef, graphName, type.toLowerCase());
          break;
        }

        case "PDF": {
          await exportToPDF(graphRef, graphName);
          break;
        }

        default:
          throw new Error(`Unsupported export type: ${type}`);
      }
    } catch (error) {
      console.error(`${type} export failed:`, error);
    }
  };

  useEffect(() => {
    fetchPerformanceSeries();
  }, [
    fetchPerformanceSeries,
    activeLocation,
    params?.startDate,
    params?.endDate,
  ]);

  return (
    <div className="flex flex-col gap-6 text-sm">
      <PageHeader
        heading="Dashboard"
        subHeading="Google Business Profile performance"
      />

      {/* Filters */}
      <div className="p-6 grid grid-cols-12 gap-6 border border-gray-300 rounded-xl">
        <FormField
          id="range"
          label="Quick Range"
          colSpan="col-span-12 xl:col-span-4"
        >
          <CustomRadioButtons
            id="range"
            value={range}
            options={RANGE_OPTIONS}
            onChange={(value) => handleRangeSelection(value)}
          />
        </FormField>

        <FormField
          id="startDate"
          label="Start Date"
          colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
          required
        >
          <CustomDatepicker
            id="startDate"
            max={formatDateToISO(params?.endDate)}
            value={params?.startDate}
            onChange={(e) => {
              changeParams("startDate", e.target.value);
              setRange("");
            }}
          />
        </FormField>

        <FormField
          id="endDate"
          label="End Date"
          colSpan="col-span-12 sm:col-span-6 xl:col-span-4"
          required
        >
          <CustomDatepicker
            id="endDate"
            min={formatDateToISO(params?.startDate)}
            max={formatDateToISO(today)}
            value={params?.endDate}
            onChange={(e) => {
              changeParams("endDate", e.target.value);
              setRange("");
            }}
          />
        </FormField>

        <div className="col-span-12 border-b border-gray-300"></div>

        <div className="col-span-12 sm:col-span-6 self-center">
          <span className="font-medium">Last updated: </span>
          <span>{formatDateInAlphaNumericWithTime(lastUpdated)}</span>
        </div>

        {/* Action Buttons */}
        <div className="col-span-12 sm:col-span-6 flex items-center justify-end gap-3">
          <CustomButton
            icon={RefreshCcw}
            name="Refresh"
            onClick={fetchPerformanceSeries}
            loading={detailsLoading}
          />

          <Popover
            content={
              <div className="p-2 w-37.5 flex flex-col gap-1">
                {EXPORT_OPTIONS.map(({ type, icon }) => (
                  <button
                    key={type}
                    type="button"
                    disabled={detailsLoading || !details?.metrics?.length}
                    onClick={() => handleExport(type)}
                    className="px-3 py-1.5 flex items-center gap-1.5 font-medium text-left text-sm bg-gray-100 hover:bg-gray-200 rounded cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <img src={icon} alt={type} className="size-4.5" /> {type}
                  </button>
                ))}
              </div>
            }
            styles={{
              container: {
                padding: 0,
              },
            }}
            trigger="click"
          >
            <CustomButton
              name="Export"
              icon={Download}
              disabled={detailsLoading || !details?.metrics?.length}
            />
          </Popover>
        </div>
      </div>

      {/* Graph */}
      <div ref={graphRef} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {detailsLoading && !metrics?.length ? (
          <DashboardGraphSkeleton count={skeletonCount} />
        ) : (
          <Suspense fallback={<DashboardGraphSkeleton count={skeletonCount} />}>
            {details?.metrics?.map((metrics, idx) => (
              <DashboardGraphs
                key={metrics?.metric || idx}
                metrics={metrics}
                idx={idx}
              />
            ))}
          </Suspense>
        )}
      </div>
    </div>
  );
};

export default Dashboard;
