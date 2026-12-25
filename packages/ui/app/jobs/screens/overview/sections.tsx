import type { ReactNode } from "react";
import type { TimeRange } from "../../analytics/range";
import type {
  RunnerAnalyticsRowDto,
  RunnerAnalyticsSeriesDto,
  RunnersAnalyticsDto,
  WorkerAnalyticsRowDto,
  WorkerAnalyticsSeriesDto,
  WorkersAnalyticsDto,
} from "../../api/types";
import type { PageWindow } from "../../../kit/components/pagerState";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AnalyticsError } from "../../analytics/AnalyticsError";
import { RangeCaption } from "../../analytics/RangeCaption";
import { useAnalyticsRange } from "../../analytics/useAnalyticsRange";
import {
  analyticsKeys,
  derivedInFlight,
  describeAxis,
  getRunnersAnalytics,
  getWorkersAnalytics,
  isRangeNotRetained,
} from "../../api/analytics";
import { MAX_ANALYTICS_SERIES } from "../../api/contract";
import { queuePath } from "../../api/queues";
import { runnerPath } from "../../api/runners";
import { workerPath } from "../../api/workers";
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { Pager } from "../../../kit/components/Pager";
import { Sparkline } from "../../components/Sparkline";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { useApiClient } from "../../context";
import { useFormat, useText } from "../../../kit/i18n";
import { usePollInterval } from "../../live";
import { useCan } from "../../meta/hooks";
import { POLL_INTERVAL_MS } from "../../queryClient";
import { Link } from "../../router";
import { useRunnerPagesRouted, useWorkerPagesRouted } from "../workers/routed";
import { useAnalyticsGate } from "./gate";
import { OVERVIEW_SECTIONS_TEXT } from "./sectionsText";

/**
 * The Overview's Runners and Workers sections.
 *
 * **Each section costs two requests, whatever the entity count.** The roll-up
 * read brings back one summed series plus a page of scalar rows, and a single
 * batch read brings back the sparklines of the rows *actually on screen* —
 * `ids=` / `keys=`, capped at `meta.analytics.maxSeries`, which is also the
 * page size, so one page is always exactly one batch request. A namespace with
 * 200 workers therefore costs three series (jobs, the runners roll-up, the
 * workers roll-up) and one page of sparklines, not 200 series.
 *
 * Every axis and every caption is written from the resolution the **response**
 * reports, never the one the request asked for.
 */

/** A worker's mean busyness is shown to one decimal place. */
const ONE_DECIMAL: Intl.NumberFormatOptions = {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
};

/** How often a section's sparklines are re-read; no event announces a bucket, so they poll even while live. */
const ANALYTICS_REFETCH_MS = 30_000;

/** What every Overview section takes: the range it shows, and the control to render in its header. */
export interface SectionProps {
  /** The range this section is read over. */
  range: TimeRange;
  /** This section's own range control, or `null` while the page-wide one is in force. */
  picker: ReactNode;
}

/** Props of {@link Figure}. */
interface FigureProps {
  /** What it counts. */
  label: string;
  /** The figure, already formatted. */
  value: string;
  /** A qualifier below it, e.g. that a number is derived. */
  hint?: string;
}

/** A message's `<strong>` tag. */
function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** One headline figure of a section. */
function Figure({ label, value, hint }: FigureProps) {
  return (
    <div className="stat">
      <dt className="stat-label">{label}</dt>
      <dd className="stat-value">{value}</dd>
      {hint && <dd className="stat-hint">{hint}</dd>}
    </div>
  );
}

/** What {@link usePage} works out. */
interface PageState extends PageWindow {
  /** Sets the window the pager asked for. */
  setWindow: (next: PageWindow) => void;
}

/**
 * The page of rows on screen, and the pager driving it.
 *
 * The page size is capped at `meta.analytics.maxSeries` so the sparklines of
 * one page are always exactly one batch request; the rows themselves came back
 * with the roll-up, so turning a page costs no further roll-up read.
 */
function usePage(rowCount: number, maxSeries: number): PageState {
  const [window, setWindow] = useState<PageWindow>(() => ({
    offset: 0,
    limit: maxSeries,
  }));
  return {
    // A shrinking list (a narrower range, an entity gone) must not leave the
    // pager stranded past the end with nothing to show.
    offset: window.offset < rowCount ? window.offset : 0,
    limit: Math.max(1, Math.min(window.limit, maxSeries)),
    setWindow,
  };
}

/** The Overview's Runners section: one summed series, a headline, and a page of runners. */
export function RunnersSection({ range, picker }: SectionProps) {
  const t = useText(OVERVIEW_SECTIONS_TEXT);
  const f = useFormat();
  const api = useApiClient();
  const enabled = useAnalyticsGate("runners");
  // A runner links to its page only where those pages are routed for this
  // caller; otherwise the name is plain text. A row is built from what was
  // recorded in the range, so it can name a runner the API no longer knows —
  // a fleet host reporting counts for ids it holds no record of. The link
  // then lands on the runner screen's own "no longer exists" state, which is
  // the honest answer. (Measured by the examples session: `runners.remove()`
  // is *not* a route to that — a removed runner stays in the registry and
  // still answers `GET /runners/:id`. Workers are the opposite: close one and
  // it leaves `GET /workers` while its analytics row remains.)
  const linkRunners = useRunnerPagesRouted();
  const { analytics, key, request } = useAnalyticsRange(range);
  const maxSeries = analytics?.maxSeries ?? MAX_ANALYTICS_SERIES;
  const refetchInterval = usePollInterval(POLL_INTERVAL_MS);

  const rollup = useQuery({
    queryKey: analyticsKeys.runners(key),
    queryFn: ({ signal }) =>
      getRunnersAnalytics(api, request(), undefined, signal),
    enabled,
    refetchInterval,
  });

  const rows: readonly RunnerAnalyticsRowDto[] = rollup.data?.rows ?? [];
  const page = usePage(rows.length, maxSeries);
  const visible = rows.slice(page.offset, page.offset + page.limit);
  const ids = visible.map((row) => row.runner);

  const series = useQuery({
    queryKey: analyticsKeys.runnerSeries(ids, key),
    queryFn: ({ signal }) => getRunnersAnalytics(api, request(), ids, signal),
    enabled: enabled && ids.length > 0,
    refetchInterval: ANALYTICS_REFETCH_MS,
    staleTime: ANALYTICS_REFETCH_MS - 5_000,
  });
  const byId = new Map<string, RunnerAnalyticsSeriesDto>(
    (series.data?.seriesByRunner ?? []).map((entry) => [entry.runner, entry]),
  );

  if (!enabled) {
    return null;
  }
  return (
    <Card
      title={t("runners")}
      actions={picker}
      className="analytics-section"
    >
      <div data-testid="runners-analytics">
        <RangeCaption
          range={rollup.data?.series.range}
          testId="runners-range-caption"
        />
        {rollup.isPending ? (
          <Spinner
            label={t("loadingRunners")}
            showLabel
          />
        ) : rollup.isError ? (
          <AnalyticsError
            error={rollup.error}
            title={t("runnersError")}
            onRetry={() => void rollup.refetch()}
            testId="runners-range-not-retained"
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title={t("noRunnersTitle")}
            description={t("noRunnersDescription")}
          />
        ) : (
          <>
            <RunnersHeadline data={rollup.data} />
            <Table label={t("runners")}>
              <thead>
                <tr>
                  <th scope="col">{t("columnRunner")}</th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("started")}
                  </th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("succeeded")}
                  </th>
                  <th
                    scope="col"
                    className="num"
                    title={t("failedMeans")}
                  >
                    {t("failed")}
                  </th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("timedOutKilled")}
                  </th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("runningNow")}
                  </th>
                  <th scope="col">{t("columnRuns")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr
                    key={row.runner}
                    data-testid={`runner-analytics-row-${row.runner}`}
                  >
                    <th
                      scope="row"
                      className="queue-name"
                    >
                      {linkRunners ? (
                        <Link
                          to={runnerPath(row.runner)}
                          title={t("runnerLink", { runner: row.runner })}
                        >
                          {row.runner}
                        </Link>
                      ) : (
                        row.runner
                      )}
                    </th>
                    <td className="num">{f.number(row.totals.started)}</td>
                    <td className="num">{f.number(row.totals.succeeded)}</td>
                    <td className="num">{f.number(row.totals.failed)}</td>
                    <td className="num">
                      {f.number(row.totals.timeout)} /{" "}
                      {f.number(row.totals.killed)}
                    </td>
                    <td className="num">{f.number(row.runningNow)}</td>
                    <td>
                      <RowSparkline
                        failed={series.isError ? series.error : null}
                        entry={byId.get(row.runner)}
                        render={(entry) => (
                          <Sparkline
                            values={entry.runs.buckets.map(
                              (bucket) => bucket.started,
                            )}
                            secondary={entry.runs.buckets.map(
                              (bucket) => bucket.failed,
                            )}
                            label={t("runnerSparkline", {
                              runner: row.runner,
                              started: f.number(entry.runs.totals.started),
                              failed: f.number(entry.runs.totals.failed),
                              axis: describeAxis(entry.runs.range),
                            })}
                          />
                        )}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {rows.length > page.limit && (
              <Pager
                label={t("runnerPages")}
                offset={page.offset}
                limit={page.limit}
                total={rows.length}
                itemCount={visible.length}
                maxPageSize={maxSeries}
                onChange={page.setWindow}
              />
            )}
            {rollup.data.truncated && (
              <p
                className="notice"
                role="note"
                data-testid="runners-truncated"
              >
                {t("runnersTruncated", {
                  count: rows.length,
                  total: f.number(rollup.data.totalRows),
                })}
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

/** The Runners section's headline: the summed series, its totals, and the instantaneous `runningNow`. */
function RunnersHeadline({
  data,
}: {
  /** The roll-up response. */
  data: RunnersAnalyticsDto;
}) {
  const t = useText(OVERVIEW_SECTIONS_TEXT);
  const f = useFormat();
  const { series, runningNow, truncated } = data;
  return (
    <div className="analytics-headline">
      <dl
        className="stat-grid"
        aria-label={t("runnerTotals")}
      >
        <Figure
          label={t("started")}
          value={f.number(series.totals.started)}
        />
        <Figure
          label={t("succeeded")}
          value={f.number(series.totals.succeeded)}
        />
        <Figure
          label={t("failed")}
          value={f.number(series.totals.failed)}
          hint={t("failedMeans")}
        />
        <Figure
          label={t("timedOutKilled")}
          value={`${f.number(series.totals.timeout)} / ${f.number(series.totals.killed)}`}
        />
        <Figure
          label={t("runningNow")}
          value={f.number(runningNow)}
          hint={truncated ? t("runningNowHintTruncated") : t("runningNowHint")}
        />
      </dl>
      <div className="analytics-charts">
        <Sparkline
          values={series.buckets.map((bucket) => bucket.started)}
          secondary={series.buckets.map((bucket) => bucket.failed)}
          label={t("everyRunner", {
            started: f.number(series.totals.started),
            failed: f.number(series.totals.failed),
            axis: describeAxis(series.range),
          })}
          width={240}
        />
        <Sparkline
          values={derivedInFlight(series.buckets)}
          label={t("inFlight", { axis: describeAxis(series.range) })}
          width={240}
        />
        <p className="analytics-note">
          {t.rich("inFlightNote", { strong: strongTag })}
        </p>
      </div>
    </div>
  );
}

/** The Overview's Workers section: one summed series, a headline, and a page of worker keys. */
export function WorkersSection({ range, picker }: SectionProps) {
  const t = useText(OVERVIEW_SECTIONS_TEXT);
  const f = useFormat();
  const api = useApiClient();
  const enabled = useAnalyticsGate("workers");
  // The same gates the Workers page uses: a key links only where the worker
  // pages are routed for this caller, and a queue only with `queues.list`.
  // A row whose key is not linkable still reads as plain text.
  const linkKeys = useWorkerPagesRouted();
  const canQueues = useCan("queues.list");
  const { analytics, key, request } = useAnalyticsRange(range);
  const maxSeries = analytics?.maxSeries ?? MAX_ANALYTICS_SERIES;
  const refetchInterval = usePollInterval(POLL_INTERVAL_MS);

  const rollup = useQuery({
    queryKey: analyticsKeys.workers(key),
    queryFn: ({ signal }) =>
      getWorkersAnalytics(api, request(), undefined, signal),
    enabled,
    refetchInterval,
  });

  const rows: readonly WorkerAnalyticsRowDto[] = rollup.data?.rows ?? [];
  const page = usePage(rows.length, maxSeries);
  const visible = rows.slice(page.offset, page.offset + page.limit);
  // The stable key, never the per-incarnation id: a rolling redeploy would
  // otherwise end one series and start another.
  const keys = visible.map((row) => row.key);

  const series = useQuery({
    queryKey: analyticsKeys.workerSeries(keys, key),
    queryFn: ({ signal }) => getWorkersAnalytics(api, request(), keys, signal),
    enabled: enabled && keys.length > 0,
    refetchInterval: ANALYTICS_REFETCH_MS,
    staleTime: ANALYTICS_REFETCH_MS - 5_000,
  });
  const byKey = new Map<string, WorkerAnalyticsSeriesDto>(
    (series.data?.seriesByKey ?? []).map((entry) => [entry.key, entry]),
  );

  if (!enabled) {
    return null;
  }
  return (
    <Card
      title={t("workers")}
      actions={picker}
      className="analytics-section"
    >
      <div data-testid="workers-analytics">
        <RangeCaption
          range={rollup.data?.series.range}
          testId="workers-range-caption"
        />
        {rollup.isPending ? (
          <Spinner
            label={t("loadingWorkers")}
            showLabel
          />
        ) : rollup.isError ? (
          <AnalyticsError
            error={rollup.error}
            title={t("workersError")}
            onRetry={() => void rollup.refetch()}
            testId="workers-range-not-retained"
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title={t("noWorkersTitle")}
            description={t("noWorkersDescription")}
          />
        ) : (
          <>
            <WorkersHeadline data={rollup.data} />
            <Table label={t("workers")}>
              <thead>
                <tr>
                  <th scope="col">{t("columnWorker")}</th>
                  <th scope="col">{t("columnQueue")}</th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("completed")}
                  </th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("failed")}
                  </th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("columnBusy")}
                  </th>
                  <th scope="col">{t("columnJobs")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr
                    key={row.key}
                    data-testid={`worker-analytics-row-${row.key}`}
                  >
                    <th
                      scope="row"
                      className="queue-name"
                    >
                      {linkKeys ? (
                        <Link
                          to={workerPath(row.queue, row.key)}
                          title={t("workerLink", { key: row.key })}
                        >
                          {row.key}
                        </Link>
                      ) : (
                        row.key
                      )}
                    </th>
                    <td>
                      {canQueues ? (
                        <Link to={queuePath(row.queue)}>{row.queue}</Link>
                      ) : (
                        row.queue
                      )}
                    </td>
                    <td className="num">{f.number(row.totals.completed)}</td>
                    <td className="num">{f.number(row.totals.failed)}</td>
                    <td className="num">
                      {row.busyness ? (
                        row.busyness.samples === 0 ? (
                          <span
                            className="muted"
                            title={t("noSamples")}
                          >
                            —
                          </span>
                        ) : (
                          `${f.number(row.busyness.activeMean, ONE_DECIMAL)} / ${f.number(row.busyness.concurrency)}`
                        )
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      <RowSparkline
                        failed={series.isError ? series.error : null}
                        entry={byKey.get(row.key)}
                        render={(entry) => (
                          <Sparkline
                            values={entry.jobs.buckets.map(
                              (bucket) => bucket.completed,
                            )}
                            secondary={entry.jobs.buckets.map(
                              (bucket) => bucket.failed,
                            )}
                            label={t("workerSparkline", {
                              key: row.key,
                              completed: f.number(entry.jobs.totals.completed),
                              failed: f.number(entry.jobs.totals.failed),
                              axis: describeAxis(entry.jobs.range),
                            })}
                          />
                        )}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {rows.length > page.limit && (
              <Pager
                label={t("workerPages")}
                offset={page.offset}
                limit={page.limit}
                total={rows.length}
                itemCount={visible.length}
                maxPageSize={maxSeries}
                onChange={page.setWindow}
              />
            )}
            {rollup.data.truncated && (
              <p
                className="notice"
                role="note"
                data-testid="workers-truncated"
              >
                {t("workersTruncated", {
                  count: rows.length,
                  total: f.number(rollup.data.totalRows),
                })}
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

/** The Workers section's headline: the summed throughput series and its totals. */
function WorkersHeadline({
  data,
}: {
  /** The roll-up response. */
  data: WorkersAnalyticsDto;
}) {
  const t = useText(OVERVIEW_SECTIONS_TEXT);
  const f = useFormat();
  const { series } = data;
  return (
    <div className="analytics-headline">
      <dl
        className="stat-grid"
        aria-label={t("workerTotals")}
      >
        <Figure
          label={t("completed")}
          value={f.number(series.totals.completed)}
        />
        <Figure
          label={t("failed")}
          value={f.number(series.totals.failed)}
        />
        <Figure
          label={t("workerKeys")}
          value={f.number(data.totalRows)}
          hint={t("workerKeysHint")}
        />
      </dl>
      <div className="analytics-charts">
        <Sparkline
          values={series.buckets.map((bucket) => bucket.completed)}
          secondary={series.buckets.map((bucket) => bucket.failed)}
          label={t("everyWorker", {
            completed: f.number(series.totals.completed),
            failed: f.number(series.totals.failed),
            axis: describeAxis(series.range),
          })}
          width={240}
        />
        <p
          className="analytics-note"
          data-testid="workers-rows-note"
        >
          {t("rowsNote")}
        </p>
      </div>
    </div>
  );
}

/** Props of {@link RowSparkline}. */
interface RowSparklineProps<TEntry> {
  /** The batch entry for this row, or `undefined` while the batch read is in flight. */
  entry: TEntry | undefined;
  /** The batch read's error, or `null` — a failed batch leaves the rows and only loses their sparklines. */
  failed: Error | null;
  /** Draws the sparkline once the entry arrived. */
  render: (entry: TEntry) => ReactNode;
}

/** One row's sparkline cell: the chart, "unavailable" when the batch failed, or a placeholder while it loads. */
function RowSparkline<TEntry>({
  entry,
  failed,
  render,
}: RowSparklineProps<TEntry>) {
  const t = useText(OVERVIEW_SECTIONS_TEXT);
  return (
    <span className="sparkline-cell">
      {entry ? (
        render(entry)
      ) : failed ? (
        <span
          className="muted"
          title={failed.message}
        >
          {isRangeNotRetained(failed) ? t("notKept") : t("unavailable")}
        </span>
      ) : (
        <span
          className="sparkline-placeholder"
          aria-hidden="true"
        />
      )}
    </span>
  );
}
