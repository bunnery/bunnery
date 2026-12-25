import type { RunnerListItemDto } from "../../api/types";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useId } from "react";
import { listRunners, runnerKeys, runnerPath } from "../../api/runners";
import { Badge } from "../../../kit/components/Badge";
import { PageHeader } from "../../../kit/components/PageHeader";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { Pager } from "../../../kit/components/Pager";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { Toolbar } from "../../../kit/components/Toolbar";
import { clientWindow } from "../../../kit/components/useClientPage";
import { useApiClient } from "../../context";
import { useText } from "../../../kit/i18n";
import { SEARCH_SHORTCUT } from "../../layout/shortcuts";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { intParam, useUrlParams } from "../queues/urlState";
import { useListRefetchInterval, useRunnerListLive } from "./live";
import { filterRunners, orderRunners, runnerStatusBadge } from "./runnerFormat";
import { RUNNERS_TEXT } from "./text";

/**
 * Runners per page.
 *
 * Twenty-five: a runner row is three short cells, so a page holds more than a
 * queue's, and a namespace registering one runner per report or sweep reaches
 * a few dozen. The window lives in the URL, like `/queues`, since the whole
 * screen is this one list and a link should reproduce the page being read.
 */
const RUNNER_PAGE_SIZE = 25;

/**
 * One row: a local runner with its name and lifecycle status, or the id of one
 * registered in another process, with its shared paused flag; either one's
 * run in flight is marked.
 */
function RunnerRow({ item }: { item: RunnerListItemDto }) {
  const t = useText(RUNNERS_TEXT);
  const status = item.status ? runnerStatusBadge(item.status) : null;
  return (
    <tr data-testid={`runner-row-${item.id}`}>
      <td>
        <Link
          to={runnerPath(item.id)}
          className="runner-link"
        >
          {item.isLocal && item.name && item.name !== item.id
            ? item.name
            : item.id}
        </Link>
        {item.isLocal && item.name && item.name !== item.id && (
          <code className="runner-id muted">{item.id}</code>
        )}
      </td>
      <td className="runners-where">
        {item.isLocal ? (
          <Badge tone="accent">{t("local")}</Badge>
        ) : (
          <Badge
            tone="neutral"
            title={t("otherProcessHint")}
          >
            {t("otherProcess")}
          </Badge>
        )}
      </td>
      <td className="runners-status">
        {status ? (
          <Badge
            tone={status.tone}
            title={status.hint}
          >
            {status.label}
          </Badge>
        ) : item.isPaused ? (
          <Badge
            tone="warning"
            title={t("pausedHint")}
          >
            {t("paused")}
          </Badge>
        ) : (
          <Badge
            tone="neutral"
            title={t("activeHint")}
          >
            {t("active")}
          </Badge>
        )}{" "}
        {item.isRunning && (
          <Badge
            tone="accent"
            title={t("inFlightHint")}
          >
            {t("inFlight")}
          </Badge>
        )}
      </td>
    </tr>
  );
}

/** `/runners`: every runner in the namespace, local first; filtered in the browser. */
export function RunnersListScreen() {
  const t = useText(RUNNERS_TEXT);
  const api = useApiClient();
  const canList = useCan("runners.list");
  const [params, update] = useUrlParams();
  const filterId = useId();
  const filter = params.get("search") ?? "";
  const deferredFilter = useDeferredValue(filter);

  const refetchInterval = useListRefetchInterval();
  useRunnerListLive(canList);
  const runners = useQuery({
    queryKey: runnerKeys.list(),
    queryFn: ({ signal }) => listRunners(api, signal),
    refetchInterval,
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

  const all = runners.data ? orderRunners(runners.data.items) : [];
  const shown = filterRunners(all, deferredFilter);
  const localCount = all.filter((item) => item.isLocal).length;
  // The list is read whole and filtered in the browser, so the page is cut
  // here too; the window is in the URL, as on `/queues`.
  const page = clientWindow(shown.length, {
    offset: intParam(params, "offset", 0),
    limit: intParam(params, "limit", RUNNER_PAGE_SIZE),
  });
  const rows = shown.slice(page.offset, page.offset + page.limit);

  return (
    <div
      className="screen"
      data-testid="runners-list"
    >
      <PageHeader title={t("title")} />
      <Toolbar
        label={t("search")}
        search={
          <div className="search">
            <label
              htmlFor={filterId}
              className="visually-hidden"
            >
              {t("filterLabel")}
            </label>
            <input
              id={filterId}
              type="search"
              className="input"
              placeholder={t("filterPlaceholder")}
              {...SEARCH_SHORTCUT}
              value={filter}
              maxLength={200}
              onChange={(event) =>
                update({ search: event.target.value, offset: null })
              }
            />
          </div>
        }
      />
      <>
        {runners.isPending ? (
          <Spinner
            label={t("loading")}
            showLabel
          />
        ) : runners.isError ? (
          <ErrorView
            error={runners.error}
            title={t("loadError")}
            onRetry={() => void runners.refetch()}
          />
        ) : all.length === 0 ? (
          <EmptyState
            title={t("emptyTitle")}
            description={t("emptyDescription")}
          />
        ) : shown.length === 0 ? (
          <EmptyState
            title={t("noMatchTitle")}
            description={t("noMatchDescription", {
              filter: deferredFilter.trim(),
            })}
          />
        ) : (
          <>
            <Table label={t("table")}>
              <thead>
                <tr>
                  <th scope="col">{t("colRunner")}</th>
                  <th
                    scope="col"
                    className="runners-where"
                  >
                    {t("colWhere")}
                  </th>
                  <th
                    scope="col"
                    className="runners-status"
                  >
                    {t("colStatus")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <RunnerRow
                    key={item.id}
                    item={item}
                  />
                ))}
              </tbody>
            </Table>
            {page.paged && (
              <Pager
                label={t("pages")}
                offset={page.offset}
                limit={page.limit}
                total={shown.length}
                itemCount={rows.length}
                onChange={(next) =>
                  update({
                    offset: next.offset > 0 ? String(next.offset) : null,
                    limit:
                      next.limit === RUNNER_PAGE_SIZE
                        ? null
                        : String(next.limit),
                  })
                }
              />
            )}
            <p
              className="muted runners-count"
              data-testid="runners-count"
            >
              {t("count", {
                local: localCount,
                other: all.length - localCount,
                filtered: shown.length < all.length ? "yes" : "no",
                shown: shown.length,
              })}
            </p>
          </>
        )}
      </>
    </div>
  );
}
