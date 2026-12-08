import { useCallback, useEffect, useRef, useState } from "react";

import { useNavigate } from "react-router-dom";
import {
  FilePenLine,
  LoaderCircle,
  Plus,
  RefreshCcw,
  Search,
  Trash2,
} from "lucide-react";

import DataTable from "../../components/DataTable";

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
  openProviderPost,
} from "../../utils/providerPostUrl";
import {
  getPostDeleteErrorMessage,
  isPostDeleteDisabled,
} from "../../utils/postDeleteUi";

import useApi from "../../hooks/useApi";
import useListParams from "../../hooks/useListParams";

import { postsEndpoints } from "../../services/posts.service";

import { useNotify } from "../../context/notification/useNotify";
import { useLocation } from "../../context/location/useLocation";

import { BADGE_STATUS_COLORS } from "../../constant";

const DEFAULT_PARAMS = {
  keyword: null,
  status: "all",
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

const Posts = () => {
  const { notify } = useNotify();
  const { activeLocation, setDisbledLocationUpdate } = useLocation();

  const navigate = useNavigate();

  const { loading, callApi } = useApi();

  const [result, setResult] = useState(null);
  const listRequest = useRef(null);
  const currentResult = result?.locationId === activeLocation ? result : null;
  const { posts = [], pagination, lastSyncedAt } = currentResult?.data || {};

  const [deletingPostIds, setDeletingPostIds] = useState(() => new Set());
  const deletingPostIdsRef = useRef(new Set());

  const {
    params,
    draftParams,
    getParams,
    changeParams,
    changeDraftParam,
    applyDraftParams,
  } = useListParams(DEFAULT_PARAMS, {
    syncWithUrl: true,
    urlKeys: ["keyword", "status", "page"],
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

  const deletePost = async (postId) => {
    if (deletingPostIdsRef.current.has(postId)) return;

    deletingPostIdsRef.current.add(postId);
    setDeletingPostIds(new Set(deletingPostIdsRef.current));

    callApi(`deleting:${postId}`, () => postsEndpoints.deletePost(postId), {
      onSuccess: () => {
        fetchPosts();
        notify.msgSuccess("Post deleted!");
      },
      onError: (error) => {
        notify.msgError(getPostDeleteErrorMessage(error));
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
    if (!activeLocation) return;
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
  }, [activeLocation, fetchPosts, params]);

  const tableHeading = [
    { label: "Summary" },
    { label: "Location" },
    { label: "Status" },
    { label: "Scheduled" },
    { label: "Provider Ref" },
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
        <div className="max-w-120 text-wrap line-clamp-6 truncate">
          {formatDateInAlphaNumericWithTime(scheduled_at) || "-"}
        </div>,
        provider_post_name ? (
          <button
            type="button"
            title={
              hasProviderPostUrl
                ? "Open post on Google"
                : "Public post URL unavailable"
            }
            onClick={() => openProviderPost(provider_post_url)}
            disabled={!hasProviderPostUrl}
            className="max-w-120 text-left text-wrap line-clamp-6 truncate break-all enabled:text-[#7851A9] enabled:hover:underline enabled:cursor-pointer disabled:cursor-default"
          >
            {provider_post_name}
          </button>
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
            onClick={() => deletePost(id)}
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
        <div className="flex items-center justify-end gap-3">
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
      <div className="p-6 grid grid-cols-12 gap-6 border border-gray-300 rounded-xl">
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

        <div className="col-span-12 border-b border-gray-300"></div>

        <div className="col-span-12 sm:col-span-6 self-center">
          <span className="font-medium">Last synced: </span>
          <span>{formatDateInAlphaNumericWithTime(lastSyncedAt) || "-"}</span>
        </div>
      </div>

      <DataTable
        loading={Boolean(activeLocation && !currentResult)}
        tableHeading={tableHeading}
        tableBody={tableBody}
      />

      <Pagination
        currentPage={params?.page}
        totalPages={pagination?.totalPages ?? 0}
        onPageChange={(currentPage) => changeParams("page", currentPage)}
      />
    </div>
  );
};

export default Posts;
