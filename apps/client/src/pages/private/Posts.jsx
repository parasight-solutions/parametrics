import { useCallback, useEffect, useRef, useState } from "react";

import { useNavigate } from "react-router-dom";
import {
  Download,
  ExternalLink,
  FilePenLine,
  LoaderCircle,
  Plus,
  RefreshCcw,
  Search,
  Trash2,
} from "lucide-react";

import DataTable from "../../components/DataTable";
import ListDateFilters from "../../components/ListDateFilters";

import Badge from "../../components/ui/Badge";
import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import Pagination from "../../components/ui/Pagination";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import CustomSelect from "../../components/ui/CustomSelect";
import ActionButton from "../../components/ui/ActionButton";

import { formatDateInAlphaNumericWithTime } from "../../utils/dateAndTime";
import {
  isProviderPostUrl,
  postPublicationInstant,
  postsCsvColumns,
} from "../../utils/listCsvColumns";
import { listDateRangeError } from "../../utils/listDateFilters";

import useApi from "../../hooks/useApi";
import useCsvExport from "../../hooks/useCsvExport";
import useListParams from "../../hooks/useListParams";

import { postsEndpoints } from "../../services/posts.service";

import { useNotify } from "../../context/notification/useNotify";
import { useLocation } from "../../context/location/useLocation";

import { BADGE_STATUS_COLORS } from "../../constant";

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
  { label: "Draft", value: "draft" },
  { label: "Scheduled", value: "scheduled" },
  { label: "Queued", value: "queued" },
  { label: "Publishing", value: "publishing" },
  { label: "Published", value: "published" },
  { label: "Failed", value: "failed" },
];

function openProviderPost(
  value,
  openWindow = globalThis.window?.open?.bind(globalThis.window),
) {
  if (!isProviderPostUrl(value) || typeof openWindow !== "function")
    return false;

  const url = value.trim();
  openWindow(url, "_blank", "noopener,noreferrer");
  return true;
}

function isPostDeleteDisabled({ status, postId, deletingPostIds }) {
  return status === "publishing" || deletingPostIds?.has(postId) === true;
}

const Posts = () => {
  const { notify } = useNotify();
  const {
    activeLocation,
    timezone,
    selectionVersion,
    setDisbledLocationUpdate,
  } = useLocation();

  const navigate = useNavigate();

  const { loading, callApi } = useApi();

  const [result, setResult] = useState(null);
  const listRequest = useRef(null);
  const currentResult = result?.locationId === activeLocation ? result : null;
  const { posts = [], pagination, lastSyncedAt } = currentResult?.data || {};

  const [deletingPostIds, setDeletingPostIds] = useState(() => new Set());
  const deletingPostIdsRef = useRef(new Set());
  const deleteDialogRef = useRef(null);
  const [postToDelete, setPostToDelete] = useState(null);
  const isConfirmingDelete = deletingPostIds.has(postToDelete?.id);
  const currentDeleteTarget =
    postToDelete && postToDelete.locationId === activeLocation
      ? posts.find(({ id }) => id === postToDelete.id)
      : null;
  const canConfirmDelete = Boolean(
    currentDeleteTarget &&
    currentDeleteTarget.paused_reason !== "google_publish_uncertain" &&
    !isPostDeleteDisabled({
      status: currentDeleteTarget.status,
      postId: currentDeleteTarget.id,
      deletingPostIds,
    }),
  );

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
  const {
    exportCsv,
    exporting,
    label: exportLabel,
  } = useCsvExport({
    fetchPage: postsEndpoints.getPosts,
    params,
    locationId: activeLocation,
    timezone,
    scopeVersion: selectionVersion,
    recordsKey: "posts",
    columns: postsCsvColumns,
    onError: notify.msgError,
  });

  const fetchPosts = useCallback(() => {
    const request = listRequest.current;
    if (!request || request.locationId !== activeLocation) return;

    request.controller?.abort();
    const controller = new AbortController();
    request.controller = controller;
    const { signal } = controller;

    const apiParams = { locationId: activeLocation, ...getParams() };

    return callApi(
      "postsLoading",
      () => postsEndpoints.getPosts(apiParams, signal),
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
        atLast: () => {
          if (request.controller === controller) request.controller = null;
        },
      },
    );
  }, [callApi, activeLocation, getParams]);

  const openDeleteDialog = (id, summary) => {
    setPostToDelete({ id, summary, locationId: activeLocation });
    deleteDialogRef.current.showModal();
  };

  const confirmDelete = () => {
    if (!canConfirmDelete) return;
    const postId = currentDeleteTarget.id;
    if (deletingPostIdsRef.current.has(postId)) return;

    setPostToDelete({ ...postToDelete, error: null });
    deletingPostIdsRef.current.add(postId);
    setDeletingPostIds(new Set(deletingPostIdsRef.current));

    callApi(`deleting:${postId}`, () => postsEndpoints.deletePost(postId), {
      onSuccess: () => {
        deleteDialogRef.current?.close();
        fetchPosts();
        notify.msgSuccess("Post deleted!");
      },
      onError: (error) => {
        const message = Number.isInteger(error?.statusCode)
          ? error?.message || error?.errors?.[0]?.message
          : null;

        const errorMessage =
          typeof message === "string" && message.trim()
            ? message.trim()
            : "Failed to delete post. Please try again.";

        setPostToDelete((target) =>
          target?.id === postId ? { ...target, error: errorMessage } : target,
        );
        notify.msgError(errorMessage);
      },
      atLast: () => {
        deletingPostIdsRef.current.delete(postId);
        setDeletingPostIds(new Set(deletingPostIdsRef.current));
      },
    });
  };

  const retryPost = (postId) => {
    callApi("retrying", () => postsEndpoints.retryPost(postId), {
      onSuccess: () => {
        fetchPosts();
        notify.msgSuccess("Retry posting!");
      },
      onError: () => {
        notify.msgSuccess("Failed to retry posting!");
      },
    });
  };

  const syncPosts = async () => {
    if (!activeLocation) return;
    setDisbledLocationUpdate(true);

    callApi(
      "syncingPosts",
      () => postsEndpoints.syncPosts({ locationId: activeLocation }),
      {
        onSuccess: ({ data }) => {
          const summary = data?.summary || {};

          notify.msgSuccess(
            `Posts synced: ${summary.inserted || 0} imported, ${summary.updated || 0} updated.`,
          );
          fetchPosts();
        },
        onError: (error) => {
          notify.msgError(
            error?.message ||
              error?.errors?.[0]?.message ||
              "Posts could not be synchronized. Please try again.",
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
    fetchPosts();

    const interval = setInterval(() => {
      if (!request.controller) fetchPosts();
    }, 10000);

    return () => {
      clearInterval(interval);
      request.controller?.abort();
      listRequest.current = null;
    };
  }, [activeLocation, dateError, fetchPosts, params]);

  const tableHeading = [
    { label: "Summary" },
    { label: "Location" },
    { label: "Status" },
    {
      label: timezone ? (
        <div>
          <p>Scheduled</p>
          <p className="text-xs">({timezone})</p>
        </div>
      ) : (
        "Scheduled"
      ),
    },
    { label: "Posted At" },
    { label: "Google" },
    { label: "Error" },
    { label: "Actions" },
  ];

  const tableBody = posts?.map((post) => {
    const {
      id,
      summary,
      status,
      scheduled_at,
      location,
      provider_post_name,
      provider_post_url,
      provider_error,
      paused_reason,
    } = post || {};
    const { title } = location || {};

    const isPublished = status === "published";
    const postedAt = postPublicationInstant(post);
    const isFailed = status === "failed";
    const publishUncertain = paused_reason === "google_publish_uncertain";
    const pauseMessage = {
      google_disconnected: "Waiting for Google reconnection.",
      google_schedule_missed: "Reschedule this post or publish it manually.",
      google_publish_uncertain:
        "Google may have received this post. Check Google before retrying.",
    }[paused_reason];
    const isDeleting = deletingPostIds.has(id);
    const hasProviderPostUrl = isProviderPostUrl(provider_post_url);

    return {
      cells: [
        <div className="max-w-120 text-wrap line-clamp-6 truncate">
          {summary}
        </div>,
        <div className="max-w-120 text-wrap line-clamp-6 truncate">
          {title}
        </div>,
        <Badge variant={BADGE_STATUS_COLORS[status]} text={status} />,
        <div className="min-w-25 text-wrap">
          {(timezone &&
            formatDateInAlphaNumericWithTime(scheduled_at, timezone)) ||
            "-"}
        </div>,
        timezone && postedAt ? (
          <div
            dateTime={postedAt}
            title={
              postedAt === post.published_at
                ? "ParaMetrics publish confirmation"
                : "Google post creation time"
            }
            className="min-w-25 text-wrap"
          >
            {formatDateInAlphaNumericWithTime(postedAt, timezone)}
          </div>
        ) : (
          "—"
        ),
        provider_post_name || hasProviderPostUrl ? (
          <CustomButton
            type="button"
            name="Open"
            icon={ExternalLink}
            variant="purple_white"
            sizeVariant="small"
            title={
              hasProviderPostUrl
                ? "Open post on Google"
                : "Public post URL unavailable"
            }
            onClick={() => openProviderPost(provider_post_url)}
            disabled={!hasProviderPostUrl}
          />
        ) : (
          "-"
        ),
        <div className="max-w-120 text-wrap line-clamp-6 truncate">
          {pauseMessage || provider_error || "-"}
        </div>,
        <div className="flex flex-col gap-1">
          <ActionButton
            title="Edit"
            variant="green"
            icon={FilePenLine}
            onClick={() => navigate(`${id}/edit`)}
            disabled={isPublished || publishUncertain}
          />

          <ActionButton
            type="button"
            aria-haspopup="dialog"
            title={
              status === "publishing"
                ? "Cannot delete while publishing"
                : isDeleting
                  ? "Deleting"
                  : "Delete"
            }
            variant="red"
            icon={isDeleting ? LoaderCircle : Trash2}
            iconClass={isDeleting ? "animate-spin" : ""}
            onClick={() => openDeleteDialog(id, summary)}
            disabled={
              publishUncertain ||
              isPostDeleteDisabled({
                status,
                postId: id,
                deletingPostIds,
              })
            }
          />

          <ActionButton
            title="Retry"
            variant="purple"
            icon={RefreshCcw}
            onClick={() => retryPost(id)}
            disabled={!isFailed}
          />
        </div>,
      ],
    };
  });

  return (
    <div className="flex flex-col gap-6 text-sm">
      <PageHeader
        heading="Posts"
        subHeading="Create and publish Google Business Profile updates"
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
            name="Sync Posts"
            onClick={syncPosts}
            loading={loading?.syncingPosts}
            disabled={!activeLocation}
          />

          <CustomButton
            icon={Plus}
            name="New Post"
            onClick={() => navigate("add")}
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
          help="Dates are inclusive in each location’s timezone. Published posts use the publish confirmation or Google creation date. Scheduled posts use the scheduled date. Other posts use the record creation date. Posts without the relevant date are excluded."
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

      <DataTable
        loading={Boolean(activeLocation && !currentResult && !dateError)}
        tableHeading={tableHeading}
        tableBody={dateError ? [] : tableBody}
      />

      <Pagination
        currentPage={params?.page}
        totalPages={dateError ? 0 : (pagination?.totalPages ?? 0)}
        onPageChange={(currentPage) => changeParams("page", currentPage)}
      />

      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-post-title"
        aria-describedby="delete-post-description"
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-gray-300 bg-white p-5 text-gray-900 backdrop:bg-black/40 sm:p-6"
        onClose={() => setPostToDelete(null)}
        onCancel={(event) => {
          if (deletingPostIdsRef.current.has(postToDelete?.id)) {
            event.preventDefault();
          }
        }}
      >
        <h2 id="delete-post-title" className="text-lg font-semibold">
          Delete this post?
        </h2>
        <p id="delete-post-description" className="mt-2 text-sm text-gray-700">
          This permanently removes the post. Published posts are also removed
          from Google.
        </p>
        {postToDelete?.summary && (
          <p className="mt-3 line-clamp-3 wrap-break-word rounded-lg bg-gray-50 p-3 text-sm">
            {postToDelete.summary}
          </p>
        )}
        {postToDelete?.error && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {postToDelete.error}
          </p>
        )}
        {postToDelete && !canConfirmDelete && !isConfirmingDelete && (
          <p role="status" className="mt-3 text-sm text-gray-700">
            This post is currently unavailable for deletion.
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <CustomButton
            type="button"
            name="Cancel"
            variant="white"
            disabled={isConfirmingDelete}
            onClick={() => deleteDialogRef.current.close()}
          />
          <CustomButton
            type="button"
            name="Delete post"
            variant="red"
            loading={isConfirmingDelete}
            disabled={!canConfirmDelete}
            onClick={confirmDelete}
          />
        </div>
      </dialog>
    </div>
  );
};

export default Posts;
