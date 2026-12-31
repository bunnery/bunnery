import type { WorkerServer, WorkerServiceGroup } from "../../api/workers";
import type { WorkerFilterValues } from "./filters";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useDeferredValue, useId } from "react";
import { WORKER_STATES } from "../../api/contract";
import {
  distinctValues,
  groupByService,
  hostsExposed,
  listWorkers,
  matchesWorker,
  workerKeys,
} from "../../api/workers";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { Field } from "../../../kit/components/Field";
import { Select } from "../../../kit/components/inputs";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Spinner } from "../../../kit/components/Spinner";
import { Toolbar } from "../../../kit/components/Toolbar";
import type { Text } from "../../../kit/i18n";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { SEARCH_SHORTCUT } from "../../layout/shortcuts";
import { useCan } from "../../meta/hooks";
import { useUrlParams } from "../queues/urlState";
import {
  hasWorkerFilters,
  readWorkerFilters,
  WORKER_FILTER_PARAMS,
  workerListQuery,
} from "./filters";
import { useWorkerListLive, useWorkerRefetchInterval } from "./live";
import { useWorkerPagesRouted } from "./routed";
import {
  healthLabel,
  isHealthFilter,
  matchesHealth,
  REMOTE_HEALTH_STATES,
} from "./target";
import {
  WORKER_STATE_LABEL_KEYS,
  WORKER_TABLE_TEXT,
  WORKERS_TEXT,
} from "./text";
import { WorkerTable } from "./WorkerTable";
import { isOneOf } from "../../oneOf";

/**
 * Workers per page in a server's section.
 *
 * Twenty-five: a server usually runs a handful, so the common section is one
 * page with no pager at all, while a host running a worker per queue — dozens
 * of rows carrying state, counts, memory and controls — is cut down to a
 * readable block without hiding which server it belongs to. The pager is per
 * **server section**, the table it pages: a pager per service card, or one
 * over the whole page, would have to page across the host headings that say
 * where a worker runs.
 */
const SERVER_PAGE_SIZE = 25;

/** A server's heading: `host · pid N`, or a note when the API hides hosts. */
function serverTitle(
  server: WorkerServer,
  t: Text<(typeof WORKERS_TEXT)["messages"]>,
): string {
  if (server.host === null && server.pid === null) {
    return t("hostsHidden");
  }
  return t("serverTitle", {
    host: server.host ?? t("unknownHost"),
    pid: String(server.pid ?? "?"),
  });
}

/** Renders a message's `<code>` tag. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** One server's workers, as a section inside its service's card. */
function ServerSection({
  server,
  linkQueues,
  linkKeys,
}: {
  /** The server and its workers. */
  server: WorkerServer;
  /** Whether queue names link to the queue screen (`queues.list`). */
  linkQueues: boolean;
  /** Whether stable keys link to their worker page. */
  linkKeys: boolean;
}) {
  const t = useText(WORKERS_TEXT);
  const title = serverTitle(server, t);
  return (
    <section
      className="worker-server"
      data-testid={`worker-server-${server.key}`}
    >
      <h3 className="worker-server-title">
        {title}{" "}
        <span className="muted">
          {t("workerCount", { count: server.workers.length })}
        </span>
      </h3>
      <WorkerTable
        workers={server.workers}
        label={t("serverTable", { server: title })}
        linkQueues={linkQueues}
        linkKeys={linkKeys}
        showMemory
        pageSize={SERVER_PAGE_SIZE}
      />
    </section>
  );
}

/** One service's servers: a card per service, a section per server inside it. */
function ServiceCard({
  group,
  linkQueues,
  linkKeys,
}: {
  /** The service, its servers and its worker count. */
  group: WorkerServiceGroup;
  /** Whether queue names link to the queue screen (`queues.list`). */
  linkQueues: boolean;
  /** Whether stable keys link to their worker page. */
  linkKeys: boolean;
}) {
  const t = useText(WORKERS_TEXT);
  return (
    <Card
      title={group.service ?? t("noService")}
      actions={
        <span className="muted">
          {t("workerCount", { count: group.count })}
        </span>
      }
    >
      <div data-testid={`worker-service-${group.service ?? "none"}`}>
        {group.service === null && (
          <p className="muted worker-service-note">
            {t.rich("noServiceNote", {
              code: codeTag,
            })}
          </p>
        )}
        {group.servers.map((server) => (
          <ServerSection
            key={server.key}
            server={server}
            linkQueues={linkQueues}
            linkKeys={linkKeys}
          />
        ))}
      </div>
    </Card>
  );
}

/** Props of {@link FilterSelect}. */
interface FilterSelectProps {
  /** The visible label, e.g. "Queue". */
  label: string;
  /** What "no filter" reads as, e.g. "Any queue". */
  any: string;
  /** The value in force; `""` for any. */
  value: string;
  /** The values to offer, from the unfiltered list. The value in force is offered too, even when no live worker has it any more. */
  choices: readonly string[];
  /** Sets the filter; `""` clears it. */
  onChange: (value: string) => void;
  /** How a value reads, when not as itself. */
  labelOf?: (value: string) => string;
}

/** One server-side filter: a select over the values the live workers have. */
function FilterSelect({
  label,
  any,
  value,
  choices,
  onChange,
  labelOf,
}: FilterSelectProps) {
  const t = useText(WORKERS_TEXT);
  const values =
    value !== "" && !choices.includes(value) ? [value, ...choices] : choices;
  return (
    <Field label={label}>
      <Select
        placeholder={t("chooseValue")}
        options={[
          { value: "", label: any },
          ...values.map((choice) => ({
            value: choice,
            label: labelOf ? labelOf(choice) : choice,
          })),
        ]}
        value={value}
        onChange={onChange}
      />
    </Field>
  );
}

/**
 * `/workers`: every live worker in the namespace, grouped by service, then by
 * the server hosting it.
 *
 * Queue, service, host and state are **server-side** filters, sent to
 * `GET /workers` and kept in the URL; the search box narrows what came back,
 * in the browser. The choices each filter offers come from the unfiltered
 * list, which is the same read (and cache entry) the page shows when nothing
 * is filtered, so an unfiltered page costs one request.
 */
export function WorkersListScreen() {
  const t = useText(WORKERS_TEXT);
  const tTable = useText(WORKER_TABLE_TEXT);
  const api = useApiClient();
  const canList = useCan("workers.list");
  const canQueues = useCan("queues.list");
  const linkKeys = useWorkerPagesRouted();
  const [params, update] = useUrlParams();
  const filterId = useId();
  const filter = params.get("search") ?? "";
  const deferredFilter = useDeferredValue(filter);
  const filters = readWorkerFilters(params);

  const refetchInterval = useWorkerRefetchInterval();
  useWorkerListLive(canList);
  // The unfiltered list: what each filter offers, and whether hosts show.
  const everything = useQuery({
    queryKey: workerKeys.list(),
    queryFn: ({ signal }) => listWorkers(api, {}, signal),
    refetchInterval,
    enabled: canList,
  });
  // Hosts are hidden when the workers carry none. Until the list answers the
  // page cannot tell, so a `?host=` waits for it; if it failed, the API
  // decides (and says so).
  const hostsShown = everything.isSuccess
    ? (hostsExposed(everything.data.items) ?? false)
    : everything.isError;
  const hostKnown = everything.isSuccess || everything.isError;
  const query = workerListQuery(filters, hostsShown);
  const workers = useQuery({
    queryKey: workerKeys.list(query),
    queryFn: ({ signal }) => listWorkers(api, query, signal),
    refetchInterval,
    enabled: canList && (filters.host === "" || hostKnown),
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

  const live = everything.data?.items ?? [];
  const filtered = hasWorkerFilters(filters);
  const all = workers.data?.items ?? [];
  const healthy = all.filter((worker) => matchesHealth(worker, filters.health));
  const shown = healthy.filter((worker) =>
    matchesWorker(worker, deferredFilter),
  );
  const services = groupByService(shown);
  const serverCount = services.reduce(
    (total, group) => total + group.servers.length,
    0,
  );
  const total = everything.data ? live.length : all.length;
  const setFilter = (name: keyof WorkerFilterValues) => (value: string) =>
    update({ [name]: value });
  const clearFilters = () =>
    update(
      Object.fromEntries(WORKER_FILTER_PARAMS.map((name) => [name, null])),
    );

  return (
    <div
      className="screen"
      data-testid="workers-list"
    >
      <PageHeader title={t("title")} />
      <Toolbar
        label={t("filter")}
        testId="worker-filters"
        activeCount={
          WORKER_FILTER_PARAMS.filter(
            (name) => filters[name] !== "" && (name !== "host" || hostsShown),
          ).length
        }
        search={
          <div className="search">
            <label
              htmlFor={filterId}
              className="visually-hidden"
            >
              {t("searchLabel")}
            </label>
            <input
              id={filterId}
              type="search"
              className="input"
              placeholder={t("filter")}
              {...SEARCH_SHORTCUT}
              value={filter}
              maxLength={200}
              onChange={(event) => update({ search: event.target.value })}
            />
          </div>
        }
        filters={
          <>
            <FilterSelect
              label={t("queue")}
              any={t("anyQueue")}
              value={filters.queue}
              choices={distinctValues(live, "queue")}
              onChange={setFilter("queue")}
            />
            <FilterSelect
              label={t("service")}
              any={t("anyService")}
              value={filters.service}
              choices={distinctValues(live, "service")}
              onChange={setFilter("service")}
            />
            {hostsShown && (
              <FilterSelect
                label={t("host")}
                any={t("anyHost")}
                value={filters.host}
                choices={distinctValues(live, "host")}
                onChange={setFilter("host")}
              />
            )}
            <FilterSelect
              label={t("state")}
              any={t("anyState")}
              value={filters.state}
              choices={WORKER_STATES}
              onChange={setFilter("state")}
              labelOf={(state) =>
                isOneOf(WORKER_STATES, state)
                  ? tTable(WORKER_STATE_LABEL_KEYS[state])
                  : state
              }
            />
            <FilterSelect
              label={t("health")}
              any={t("anyHealth")}
              value={filters.health}
              choices={REMOTE_HEALTH_STATES}
              onChange={setFilter("health")}
              labelOf={(state) =>
                isHealthFilter(state) ? healthLabel(state) : state
              }
            />
          </>
        }
        {...(filtered
          ? {
              actions: (
                <Button
                  size="sm"
                  onClick={clearFilters}
                >
                  {t("clearFilters")}
                </Button>
              ),
            }
          : {})}
      />
      {filters.host !== "" && hostKnown && !hostsShown && (
        <p
          className="notice"
          role="note"
          data-testid="workers-host-ignored"
        >
          {t.rich("hostIgnored", {
            host: filters.host,
            code: codeTag,
          })}
        </p>
      )}
      {workers.isPending ? (
        <Spinner
          label={t("loading")}
          showLabel
        />
      ) : workers.isError ? (
        <ErrorView
          error={workers.error}
          title={t("loadError")}
          onRetry={() => void workers.refetch()}
        />
      ) : all.length === 0 && (!filtered || total === 0) ? (
        <EmptyState
          title={t("noneTitle")}
          description={t("noneDescription")}
        />
      ) : all.length === 0 || healthy.length === 0 ? (
        <EmptyState
          title={t("noMatchTitle")}
          description={
            filters.health === ""
              ? t("noMatchDescription")
              : t("noMatchHealthDescription")
          }
          action={
            <Button
              size="sm"
              onClick={clearFilters}
            >
              {t("clearFilters")}
            </Button>
          }
        />
      ) : services.length === 0 ? (
        <EmptyState
          title={t("noSearchTitle")}
          description={t("noSearchDescription", {
            search: deferredFilter.trim(),
          })}
        />
      ) : (
        <>
          <p
            className="muted"
            data-testid="workers-count"
          >
            {t("count", { workers: shown.length, servers: serverCount })}
            {shown.length < total && ` ${t("countOf", { total })}`}
          </p>
          {services.map((group) => (
            <ServiceCard
              key={group.service ?? ""}
              group={group}
              linkQueues={canQueues}
              linkKeys={linkKeys}
            />
          ))}
        </>
      )}
    </div>
  );
}
