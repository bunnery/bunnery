import type { ReactNode } from "react";
import type { RunnerInfoDto, RunnerStatsDto } from "../../api/types";
import { useQuery } from "@tanstack/react-query";
import { getRunner, getRunnerStats, runnerKeys } from "../../api/runners";
import { Badge } from "../../../kit/components/Badge";
import { Card } from "../../../kit/components/Card";
import { DetailLayout } from "../../../kit/components/DetailLayout";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { KeyValue } from "../../../kit/components/KeyValue";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ProblemBanner } from "../../components/ProblemBanner";
import { RelativeTime } from "../../components/RelativeTime";
import { Spinner } from "../../../kit/components/Spinner";
import { useApiClient } from "../../context";
import { displayText } from "../../format";
import { useFormat, useText } from "../../../kit/i18n";
import { useCan, usePermissionsSettled } from "../../meta/hooks";
import { Link } from "../../router";
import { useParams } from "../../routing";
import { RunnerActions } from "./actions";
import {
  describeAdoption,
  describeOverridden,
  describeOverride,
  describeScheduleScope,
} from "./actions/config";
import { useRunnerLive, useRunnerRefetchInterval } from "./live";
import {
  describeConcurrency,
  describeQueueing,
  describeSchedule,
  isRunnerDenied,
  isRunnerNotFound,
  runnerBadges,
} from "./runnerFormat";
import { RunnerHistory } from "./RunnerHistory";
import { RemoteExecutorFacts } from "../workers/WorkerTargetCard";
import { RunRecordDetails } from "./RunRecord";
import type { PlainKey } from "./text";
import { RUNNER_TEXT } from "./text";

/** The counters, in the order the tiles show them, with their tile colour. */
const STAT_TILES: readonly {
  key: keyof RunnerStatsDto;
  label: PlainKey<typeof RUNNER_TEXT>;
  state?: string;
}[] = [
  { key: "success", label: "statSuccess", state: "completed" },
  { key: "failed", label: "statFailed", state: "failed" },
  { key: "timeout", label: "statTimeout", state: "delayed" },
  { key: "killed", label: "statKilled", state: "dead" },
  { key: "skipped", label: "statSkipped" },
  { key: "queued", label: "statQueued", state: "waiting" },
  { key: "total", label: "statTotal" },
];

/** Renders a message's `<code>` tag. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** Renders a message's `<strong>` tag. */
function strongTag(children: ReactNode) {
  return <strong>{children}</strong>;
}

/** Props of {@link RunnerHidden}. */
export interface RunnerHiddenProps {
  /** The API's own explanation (a 401/403 problem's `detail`), shown instead of the default sentence. */
  detail?: string;
}

/** Shown when the caller may not read this runner (`runners.read`), or the API refused. */
export function RunnerHidden({ detail }: RunnerHiddenProps) {
  const t = useText(RUNNER_TEXT);
  return (
    <div
      className="screen"
      data-testid="runner-hidden"
    >
      <EmptyState
        headingLevel={1}
        title={t("hiddenTitle")}
        description={detail ?? t("hiddenDescription")}
        action={<Link to="/runners">{t("back")}</Link>}
      />
    </div>
  );
}

/** Shown when no runner has this id. */
export function RunnerNotFound({ id }: { id: string }) {
  const t = useText(RUNNER_TEXT);
  return (
    <div
      className="screen"
      data-testid="runner-not-found"
    >
      <EmptyState
        headingLevel={1}
        title={t("notFoundTitle")}
        description={t.rich("notFoundDescription", {
          id,
          code: codeTag,
        })}
        action={<Link to="/runners">{t("back")}</Link>}
      />
    </div>
  );
}

/** Props of {@link RunnerSummary}. */
export interface RunnerSummaryProps {
  /** The runner. */
  runner: RunnerInfoDto;
}

/** The runner's settings and state as label/value rows. */
export function RunnerSummary({ runner }: RunnerSummaryProps) {
  const t = useText(RUNNER_TEXT);
  const f = useFormat();
  const runningOn = runner.runningOn;
  const localNext = runner.local?.nextRunAt ?? null;
  const tickerAt =
    localNext === null ? null : <RelativeTime value={localNext} />;
  const runningSince = runningOn ? (
    <RelativeTime value={runningOn.since} />
  ) : null;
  return (
    <KeyValue
      className="runner-summary"
      items={[
        {
          label: t("namespaceLabel"),
          value: <code>{runner.namespace}</code>,
        },
        {
          label: t("registeredHere"),
          value: runner.isLocal ? t("registeredYes") : t("registeredNo"),
          key: "isLocal",
        },
        runner.file !== undefined && {
          label: t("file"),
          value: <code>{runner.file}</code>,
        },
        {
          label: t("schedule"),
          value: (
            <span data-testid="runner-schedule">
              {describeSchedule(runner.schedule)}
            </span>
          ),
        },
        {
          label: t("nextRun"),
          value:
            runner.nextRunAt === null ? (
              t("notScheduled")
            ) : (
              <RelativeTime value={runner.nextRunAt} />
            ),
          hint:
            localNext !== null && localNext !== runner.nextRunAt
              ? t.rich("ticker", {
                  time: () => tickerAt,
                })
              : undefined,
        },
        runner.executionMode === "remote"
          ? {
              label: t("executionMode"),
              value: (
                <span data-testid="runner-mode">
                  {t("executionModeRemote")}
                </span>
              ),
              hint: t("executionModeRemoteHint"),
            }
          : {
              label: t("executionMode"),
              value: runner.executionMode,
              hint: describeOverride(runner.config, "executionMode"),
            },
        {
          label: t("runMode"),
          value: runner.runMode,
          hint: describeOverride(runner.config, "runMode"),
        },
        { label: t("queuesTriggers"), value: describeQueueing(runner) },
        {
          label: t("maxConcurrency"),
          value: (
            <span data-testid="runner-concurrency">
              {describeConcurrency(runner.maxConcurrency)}
            </span>
          ),
          hint: describeOverride(runner.config, "maxConcurrency"),
        },
        runner.schedule !== null && {
          label: t("scheduleScope"),
          key: "scheduleScope",
          value: (
            <span data-testid="runner-schedule-scope">
              {describeScheduleScope(runner.scheduleScope)}
            </span>
          ),
          hint: describeOverride(runner.config, "scheduleScope"),
        },
        runner.config !== undefined && {
          label: t("settingsOverride"),
          key: "configOverride",
          value: (
            <span data-testid="runner-config-override">
              {describeOverridden(runner.config)}
            </span>
          ),
          hint: describeAdoption(runner.config),
        },
        {
          label: t("queuedTriggers"),
          value: f.number(runner.queuedTriggers),
        },
        {
          label: t("runningOn"),
          value: runningOn
            ? t.rich("runningOnValue", {
                runId: runningOn.runId,
                hasHost: runningOn.host === undefined ? "no" : "yes",
                host: runningOn.host ?? "",
                hasPid: runningOn.pid === undefined ? "no" : "yes",
                pid: String(runningOn.pid ?? ""),
                code: codeTag,
                time: () => runningSince,
              })
            : null,
        },
        {
          label: t("updated"),
          value: <RelativeTime value={runner.updatedAt} />,
        },
        {
          label: t("lastError"),
          value: runner.lastError ? (
            <span className="runner-last-error">
              {t.rich("lastErrorValue", {
                name: runner.lastError.name,
                message: runner.lastError.message,
                strong: strongTag,
              })}
            </span>
          ) : null,
        },
      ]}
    />
  );
}

/** Props of {@link RunnerStatsTiles}. */
export interface RunnerStatsTilesProps {
  /** The counters. */
  stats: RunnerStatsDto;
}

/** The lifetime counters as tiles. */
export function RunnerStatsTiles({ stats }: RunnerStatsTilesProps) {
  const t = useText(RUNNER_TEXT);
  const f = useFormat();
  return (
    <dl
      className="stat-grid"
      aria-label={t("stats")}
      data-testid="runner-stats"
    >
      {STAT_TILES.map(({ key, label, state }) => (
        <div
          key={key}
          className={state ? `stat stat-state state-${state}` : "stat"}
        >
          <dt className="stat-label">{t(label)}</dt>
          <dd className="stat-value">{f.number(stats[key])}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The loaded runner: header, summary, stats, runs and history. */
function RunnerDetail({
  runner,
  stats,
  historyEnabled,
  breadcrumb,
  banner,
}: {
  /** The runner. */
  runner: RunnerInfoDto;
  /** Its counters: `GET /stats`, else the detail's own until that loads. */
  stats: RunnerStatsDto;
  /** Whether the history may be read (the scoped `runners.read`, settled). */
  historyEnabled: boolean;
  /** The crumbs above the title: the runners. */
  breadcrumb: readonly ReactNode[];
  /** A refresh failure, under the header. */
  banner: ReactNode;
}) {
  const t = useText(RUNNER_TEXT);
  const activeRuns = runner.local?.activeRuns ?? [];
  return (
    <>
      <PageHeader
        breadcrumb={breadcrumb}
        // Defence in depth: `getRunner`'s shape guard already refuses a
        // runner whose name is not a string, so the "(invalid)" fallback is
        // unreachable here. In practice only the unguarded list cells show it.
        title={displayText(runner.name)}
        badges={
          <>
            <span
              className="runner-badges"
              data-testid="runner-status"
            >
              {runnerBadges(runner).map((badge) => (
                <Badge
                  key={badge.label}
                  tone={badge.tone}
                  title={badge.hint}
                >
                  {badge.label}
                </Badge>
              ))}
              {!runner.isLocal && (
                <Badge tone="neutral">{t("otherProcess")}</Badge>
              )}
            </span>
            {runner.name !== runner.id && (
              <code
                className="runner-id muted"
                data-testid="runner-id"
              >
                {runner.id}
              </code>
            )}
          </>
        }
        actions={<RunnerActions runner={runner} />}
      />
      {banner}

      {!runner.isLocal && (
        <p
          className="notice"
          role="note"
          data-testid="non-local-note"
        >
          {t("nonLocalNote")}
        </p>
      )}

      <DetailLayout
        side={
          <>
            <Card title={t("cardSummary")}>
              <RunnerSummary runner={runner} />
            </Card>
            {runner.executionMode === "remote" && (
              <Card title={t("cardTarget")}>
                <RemoteExecutorFacts
                  endpoint={runner.endpoint}
                  remote={runner.remote}
                  names={t("targetNames")}
                  pending={t("targetPending")}
                />
              </Card>
            )}
          </>
        }
      >
        <Card title={t("cardStats")}>
          <RunnerStatsTiles stats={stats} />
        </Card>

        {runner.local && (
          <Card title={t("cardActiveRuns")}>
            {activeRuns.length === 0 ? (
              <p
                className="muted"
                data-testid="no-active-runs"
              >
                {t("noActiveRuns")}
              </p>
            ) : (
              <ul
                className="run-list"
                aria-label={t("cardActiveRuns")}
              >
                {activeRuns.map((run) => (
                  <li key={run.runId}>
                    <RunRecordDetails run={run} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        <Card title={t("cardLastRun")}>
          {runner.lastRun ? (
            <RunRecordDetails run={runner.lastRun} />
          ) : (
            <p className="muted">{t("noLastRun")}</p>
          )}
        </Card>

        <RunnerHistory
          runner={runner.id}
          enabled={historyEnabled}
          info={runner}
        />
      </DetailLayout>
    </>
  );
}

/**
 * `/runners/:runner`: one runner, polled faster while it runs. Needs
 * `runners.read` for the runner (scoped by the route's
 * `<RunnerPermissionScope>`); without it, or on a 401/403, the runner is
 * hidden and never fetched again.
 */
export function RunnerScreen() {
  const t = useText(RUNNER_TEXT);
  const { runner: id = "" } = useParams<{ runner: string }>();
  const api = useApiClient();
  // Scoped to the runner by the route's <RunnerPermissionScope>. Every read
  // waits for that map (`settled`), so an untargeted grant cannot send a read
  // the runner's own answer refuses; a later `false` also stops the polling.
  const canRead = useCan("runners.read");
  const settled = usePermissionsSettled();
  const allowed = canRead && settled;
  const refetchInterval = useRunnerRefetchInterval();

  const detail = useQuery({
    queryKey: runnerKeys.detail(id),
    queryFn: ({ signal }) => getRunner(api, id, signal),
    enabled: allowed,
    refetchInterval: (query) =>
      isRunnerNotFound(query.state.error) || isRunnerDenied(query.state.error)
        ? false
        : refetchInterval(query.state.data),
  });
  const stats = useQuery({
    queryKey: runnerKeys.stats(id),
    queryFn: ({ signal }) => getRunnerStats(api, id, signal),
    enabled: allowed && detail.isSuccess,
    refetchInterval: (query) =>
      isRunnerNotFound(query.state.error) || isRunnerDenied(query.state.error)
        ? false
        : refetchInterval(detail.data),
  });
  // Subscribes once the runner's map allows the read, and stops when the
  // runner turns out to be refused or gone.
  useRunnerLive(
    id,
    allowed && !isRunnerDenied(detail.error) && !isRunnerNotFound(detail.error),
  );

  if (settled && !canRead) {
    return <RunnerHidden />;
  }
  if (isRunnerDenied(detail.error)) {
    return <RunnerHidden detail={detail.error.detail} />;
  }
  if (isRunnerNotFound(detail.error)) {
    return <RunnerNotFound id={id} />;
  }
  const breadcrumb = (
    <Link
      key="runners"
      to="/runners"
    >
      {t("crumbRunners")}
    </Link>
  );
  return (
    <div
      className="screen runner-screen"
      data-testid="runner-screen"
    >
      {detail.data ? null : (
        <nav
          aria-label={t("breadcrumb")}
          className="page-header-breadcrumb"
        >
          {breadcrumb}
          <span aria-hidden="true"> / </span>
        </nav>
      )}
      {detail.data ? (
        <RunnerDetail
          runner={detail.data}
          stats={stats.data ?? detail.data.stats}
          historyEnabled={allowed}
          breadcrumb={[breadcrumb]}
          banner={
            detail.isError && (
              <ProblemBanner
                error={detail.error}
                title={t("refreshError")}
                onRetry={() => void detail.refetch()}
              />
            )
          }
        />
      ) : detail.isError ? (
        <ErrorView
          headingLevel={1}
          error={detail.error}
          title={t("loadError")}
          onRetry={() => void detail.refetch()}
        />
      ) : (
        <Spinner
          label={t("loading")}
          showLabel
        />
      )}
    </div>
  );
}
