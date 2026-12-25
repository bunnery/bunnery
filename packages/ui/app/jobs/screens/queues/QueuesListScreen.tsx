import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useId } from "react";
import { listQueuesPage, queueKeys } from "../../api/queues";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Pager } from "../../../kit/components/Pager";
import { Spinner } from "../../../kit/components/Spinner";
import { Toolbar } from "../../../kit/components/Toolbar";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { SEARCH_SHORTCUT } from "../../layout/shortcuts";
import { useCan, useMeta } from "../../meta/hooks";
import { QueueTable } from "../Overview";
import { useQueueListLive, useRefreshInterval } from "./live";
import { QUEUES_TEXT } from "./text";
import { clampLimit, intParam, useUrlParams } from "./urlState";

/** `/queues`: every queue, searchable (case-insensitive) and paged; search and page live in the URL. */
export function QueuesListScreen() {
  const api = useApiClient();
  const { limits } = useMeta();
  const canList = useCan("queues.list");
  const [params, update] = useUrlParams();
  const searchId = useId();
  const t = useText(QUEUES_TEXT);

  const search = params.get("search") ?? "";
  const deferredSearch = useDeferredValue(search);
  const limit = clampLimit(
    intParam(
      params,
      "limit",
      Math.min(limits.defaultPageSize, limits.maxQueues),
    ),
    limits.maxQueues,
  );
  const offset = intParam(params, "offset", 0);
  const query = { search: deferredSearch, offset, limit };
  const refetchInterval = useRefreshInterval("list");
  useQueueListLive(canList);

  const queues = useQuery({
    queryKey: queueKeys.page(query),
    queryFn: ({ signal }) => listQueuesPage(api, query, signal),
    refetchInterval,
    placeholderData: keepPreviousData,
    enabled: canList,
  });

  if (!canList) {
    return (
      <div className="screen">
        <PageHeader title={t("title")} />
        <EmptyState
          title={t("deniedTitle")}
          description={t("deniedDescription")}
        />
      </div>
    );
  }

  return (
    <div
      className="screen"
      data-testid="queues-list"
    >
      <PageHeader title={t("title")} />
      <Toolbar
        label={t("searchGroup")}
        search={
          <div className="search">
            <label
              htmlFor={searchId}
              className="visually-hidden"
            >
              {t("searchLabel")}
            </label>
            <input
              id={searchId}
              type="search"
              className="input"
              placeholder={t("searchPlaceholder")}
              {...SEARCH_SHORTCUT}
              value={search}
              maxLength={200}
              onChange={(event) =>
                update({ search: event.target.value, offset: null })
              }
            />
          </div>
        }
      />
      <>
        {queues.isPending ? (
          <Spinner
            label={t("loading")}
            showLabel
          />
        ) : queues.isError ? (
          <ErrorView
            error={queues.error}
            title={t("loadError")}
            onRetry={() => void queues.refetch()}
          />
        ) : queues.data.items.length === 0 && offset === 0 ? (
          deferredSearch ? (
            <EmptyState
              title={t("noMatchTitle")}
              description={t("noMatchDescription", { search: deferredSearch })}
            />
          ) : (
            <EmptyState
              title={t("emptyTitle")}
              description={t("emptyDescription")}
            />
          )
        ) : (
          <>
            <QueueTable
              items={queues.data.items}
              sparklines={false}
            />
            <Pager
              label={t("pages")}
              offset={offset}
              limit={limit}
              total={queues.data.page.total}
              itemCount={queues.data.items.length}
              hasMore={queues.data.page.hasMore}
              maxPageSize={limits.maxQueues}
              onChange={(next) =>
                update({
                  offset: next.offset > 0 ? String(next.offset) : null,
                  limit: String(next.limit),
                })
              }
            />
          </>
        )}
      </>
    </div>
  );
}
