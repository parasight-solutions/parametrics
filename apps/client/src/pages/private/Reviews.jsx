import { useCallback, useEffect, useRef, useState } from "react";

import { Empty } from "antd";
import { Download, RefreshCcw, Search } from "lucide-react";

import ReviewCard from "../../components/reviews/ReviewCard";
import ReviewCardSkeleton from "../../components/reviews/ReviewCardSkeleton";
import ListDateFilters from "../../components/ListDateFilters";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import Pagination from "../../components/ui/Pagination";
import CustomInput from "../../components/ui/CustomInput";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomButton from "../../components/ui/CustomButton";

import { formatDateInAlphaNumericWithTime } from "../../utils/dateAndTime";
import { reviewsCsvColumns } from "../../utils/listCsvColumns";
import { listDateRangeError } from "../../utils/listDateFilters";

import { reviewsEndpoints } from "../../services/reviews.service";

import useApi from "../../hooks/useApi";
import useCsvExport from "../../hooks/useCsvExport";
import useListParams from "../../hooks/useListParams";

import { useNotify } from "../../context/notification/useNotify";
import { useLocation } from "../../context/location/useLocation";

const DEFAULT_PARAMS = {
  keyword: null,
  status: "all",
  startDate: "",
  endDate: "",
  page: 1,
  perPage: 5,
};

const STATUS_OPTIONS = [
  { label: "All", value: "all" },
  { label: "Replied", value: "replied" },
  { label: "Unreplied", value: "unreplied" },
];

const Reviews = () => {
  const { notify } = useNotify();
  const {
    activeLocation,
    timezone,
    locations,
    selectionVersion,
    setDisbledLocationUpdate,
  } = useLocation();

  const { loading, callApi } = useApi();

  const [result, setResult] = useState(null);
  const listRequest = useRef(null);
  const currentResult = result?.locationId === activeLocation ? result : null;
  const { reviews = [], pagination, lastSyncedAt } = currentResult?.data || {};

  const {
    params,
    draftParams,
    getParams,
    changeParams,
    changeDraftParam,
    applyDraftParams,
    bulkUpdateParams,
  } = useListParams(DEFAULT_PARAMS, {
    syncWithUrl: true,
    urlKeys: ["keyword", "status", "startDate", "endDate", "page"],
  });
  const dateError = listDateRangeError(params, activeLocation, timezone);
  const locationName = locations?.find(
    ({ id }) => id === activeLocation,
  )?.title;
  const {
    exportCsv,
    exporting,
    label: exportLabel,
  } = useCsvExport({
    fetchPage: reviewsEndpoints.getReviews,
    params,
    locationId: activeLocation,
    timezone,
    scopeVersion: selectionVersion,
    recordsKey: "reviews",
    columns: reviewsCsvColumns(locationName),
    onError: notify.msgError,
  });

  const fetchReviews = useCallback(() => {
    const request = listRequest.current;
    if (!request || request.locationId !== activeLocation) return;

    request.controller?.abort();
    const controller = new AbortController();
    request.controller = controller;
    const { signal } = controller;

    const apiParams = { locationId: activeLocation, ...getParams() };

    return callApi(
      "reviewsLoading",
      () => reviewsEndpoints.getReviews(apiParams, signal),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (signal.aborted) return;

          setResult({ locationId: activeLocation, data });
        },
        onError: () => {
          if (signal.aborted) return;

          setResult({ locationId: activeLocation, data: null });
        },
      },
    );
  }, [callApi, activeLocation, getParams]);

  const syncReviews = async () => {
    if (!activeLocation) return;

    setDisbledLocationUpdate(true);

    callApi(
      "syncingReviews",
      () => reviewsEndpoints.syncReviews({ locationId: activeLocation }),
      {
        onSuccess: () => {
          notify.msgSuccess(`Reviews synced!`);
          fetchReviews();
        },
        onError: (error) => {
          notify.msgError(
            error?.message ||
              error?.errors?.[0]?.message ||
              "Reviews could not be synchronized. Please try again.",
          );
        },
        atLast: () => {
          setDisbledLocationUpdate(false);
        },
      },
    );
  };

  useEffect(() => {
    if (!activeLocation || dateError) return;
    const request = { locationId: activeLocation };
    listRequest.current = request;
    fetchReviews();

    return () => {
      request.controller?.abort();
      listRequest.current = null;
    };
  }, [activeLocation, dateError, fetchReviews, params]);

  return (
    <div className="flex flex-col gap-6 text-sm">
      <PageHeader
        heading="Reviews"
        subHeading="Sync Google Business Profile reviews and reply"
      >
        <div className="flex flex-wrap items-center justify-end gap-3">
          <CustomButton
            icon={Download}
            variant="purple_white"
            name={exportLabel}
            onClick={exportCsv}
            loading={exporting}
            disabled={!activeLocation || Boolean(dateError)}
          />
          <CustomButton
            icon={RefreshCcw}
            variant="purple_white"
            name="Sync Reviews"
            onClick={syncReviews}
            loading={loading?.syncingReviews}
            disabled={!activeLocation}
          />
        </div>
      </PageHeader>

      {/* Filters */}
      <div className="p-5 grid grid-cols-12 gap-5 border border-gray-300 rounded-xl">
        {/* Post Status Options */}
        <FormField
          id="status"
          label="Status"
          colSpan="col-span-12 sm:col-span-6"
        >
          <CustomSelect
            id="status"
            placeholder="Select Range"
            value={params?.status}
            options={STATUS_OPTIONS}
            onChange={(value) => changeParams("status", value)}
          />
        </FormField>

        {/* Search */}
        <div className="col-span-12 sm:col-span-6 self-end">
          <CustomInput
            icon={Search}
            type="search"
            className=""
            placeholder="Search Keywords"
            value={draftParams?.keyword}
            onChange={(e) => changeDraftParam("keyword", e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyDraftParams(["keyword"]);
            }}
          />
        </div>

        <ListDateFilters
          params={params}
          changeParams={changeParams}
          clearDates={() => bulkUpdateParams({ startDate: "", endDate: "" })}
          error={dateError}
          help="Dates are inclusive in the selected location’s timezone and use the date the review was created on Google."
        />

        <div className="col-span-12 border-b border-gray-300"></div>

        <div className="col-span-12 sm:col-span-6 self-center">
          <span className="font-medium">Last synced: </span>
          <span>
            {(timezone &&
              formatDateInAlphaNumericWithTime(lastSyncedAt, timezone)) ||
              "-"}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        {!dateError &&
        (loading?.syncingReviews || (activeLocation && !currentResult)) ? (
          <div role="status" className="flex flex-col gap-3">
            <span className="sr-only">Loading reviews</span>
            {Array.from({ length: params.perPage }, (_, index) => (
              <ReviewCardSkeleton key={index} />
            ))}
          </div>
        ) : !dateError && reviews?.length ? (
          reviews?.map((review) => (
            <ReviewCard
              key={review?.id}
              review={review}
              onReply={fetchReviews}
            />
          ))
        ) : (
          <Empty description="No Reviews available..." />
        )}
      </div>

      <Pagination
        currentPage={params?.page}
        totalPages={dateError ? 0 : (pagination?.totalPages ?? 0)}
        onPageChange={(currentPage) => changeParams("page", currentPage)}
      />
    </div>
  );
};

export default Reviews;
