import { useEffect, useState } from "react";
import { Empty, Skeleton } from "antd";
import { CalendarDays, RefreshCcw } from "lucide-react";

import Badge from "./ui/Badge";
import CustomButton from "./ui/CustomButton";
import Pagination from "./ui/Pagination";
import useApi from "../hooks/useApi";
import useListParams from "../hooks/useListParams";
import { recurrenceEndpoints } from "../services/recurrence.service";
import { formatDateInAlphaNumericWithTime } from "../utils/dateAndTime";

const DEFAULT_PARAMS = { page: 1 };
const POSTS_PER_PAGE = 5;
const POST_STATUS_VARIANTS = {
  scheduled: "purple",
  queued: "blue",
  publishing: "blue",
  published: "green",
  failed: "red",
};

const AI_STATUS = {
  pending: { text: "AI pending", variant: "yellow" },
  working: { text: "Generating content", variant: "blue" },
  done: { text: "AI content ready", variant: "green" },
  error: { text: "AI generation failed", variant: "red" },
};

export default function RecurringPosts({ locationId, refreshKey }) {
  const { callApi } = useApi();
  const { params, changeParams } = useListParams(DEFAULT_PARAMS);

  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);

  const current =
    result?.params === params &&
    result.locationId === locationId &&
    result.refreshKey === refreshKey &&
    result.revision === revision
      ? result
      : null;
  const data = current?.data;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const request = { locationId, params, refreshKey, revision };

    callApi(
      "loadingRecurringPosts",
      () =>
        recurrenceEndpoints.getPosts(
          { locationId, page: params.page, perPage: POSTS_PER_PAGE },
          signal,
        ),
      {
        loading: false,
        onSuccess: ({ data }) => {
          if (signal.aborted) return;
          const lastPage = Math.max(1, data.totalPages ?? params.page);
          if (params.page > lastPage) {
            changeParams("page", lastPage);
            return;
          }
          setResult({ ...request, data });
        },
        onError: (error) => {
          if (!signal.aborted) {
            setResult({
              ...request,
              error: error?.message || "Unable to load planned posts.",
            });
          }
        },
      },
    );
    return () => controller.abort();
  }, [callApi, changeParams, locationId, params, refreshKey, revision]);

  return (
    <section className="space-y-4 rounded-xl border border-gray-300 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-gray-900">
            Planned posts
          </h2>

          {data && (
            <p role="status" className="text-gray-600">
              {data.total} {data.total === 1 ? "post" : "posts"}
            </p>
          )}
        </div>

        <CustomButton
          type="button"
          icon={RefreshCcw}
          name="Refresh posts"
          variant="white"
          loading={!current}
          onClick={() => setRevision((value) => value + 1)}
        />
      </div>

      {!current && (
        <div role="status" aria-label="Loading planned posts">
          <Skeleton active />
          <Skeleton active />
          <Skeleton active />
          <Skeleton active />
          <Skeleton active />
        </div>
      )}

      {current?.error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800"
        >
          {current.error}
        </p>
      )}

      {data?.posts.length === 0 && (
        <Empty description="No planned posts yet." />
      )}

      {!!data?.posts.length && (
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
          {data.posts.map((post) => {
            const aiStatus = AI_STATUS[post.ai_status];

            return (
              <li key={post.id} className="space-y-2 px-3 py-3 sm:px-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {post.planned_for && (
                    <time
                      dateTime={post.planned_for}
                      className="flex items-center gap-2 text-gray-600"
                    >
                      <CalendarDays
                        aria-hidden="true"
                        size={15}
                        className="shrink-0"
                      />
                      {formatDateInAlphaNumericWithTime(post.planned_for)}
                    </time>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {post.status && (
                      <Badge
                        variant={POST_STATUS_VARIANTS[post.status]}
                        text={post.status}
                      />
                    )}

                    {post.ai_status && (
                      <Badge
                        variant={aiStatus?.variant}
                        text={aiStatus?.text || `AI: ${post.ai_status}`}
                      />
                    )}
                  </div>
                </div>

                <p className="whitespace-pre-wrap wrap-break-word text-gray-900">
                  {post.summary}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      <Pagination
        currentPage={params.page}
        totalPages={data?.totalPages ?? 0}
        onPageChange={(page) => {
          if (page !== params.page) changeParams("page", page);
        }}
      />
    </section>
  );
}
