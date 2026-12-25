import type { TimeRange } from "../../analytics/range";
import type { StateTab } from "../queues/jobFilters";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { describeRange } from "../../analytics/range";
import { RangePicker } from "../../analytics/RangePicker";
import { JOB_STATES } from "../../api/contract";
import { isSendableFilterValue, listJobs, queueKeys } from "../../api/queues";
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { Pager } from "../../../kit/components/Pager";
import { Spinner } from "../../../kit/components/Spinner";
import { UrlTabs } from "../../../kit/components/Tabs";
import { useApiClient } from "../../context";
import { useUrlTab } from "../../../kit/hooks/useUrlTab";
import { useText } from "../../../kit/i18n";
import {
  useCan,
  useFeature,
  useMeta,
  useUntargetedCanFn,
} from "../../meta/hooks";
import { ALL_STATES } from "../queues/jobFilters";
import { JobFiltersBar, JobRows } from "../queues/JobsTable";
import { refreshInterval } from "../queues/live";
import { useUrlParams } from "../queues/urlState";
import { WORKER_CARDS_TEXT } from "./text";
import {
  rangeApplies,
  readFinishedRange,
  readWorkerJobFilters,
  WORKER_JOB_PARAMS,
  writeFinishedRange,
} from "./workerJobs";
import type { StateText } from "../../components/stateText";
import { STATE_TEXT, stateHint, stateLabel } from "../../components/stateText";

/** Query parameters that restart paging when they change. */
const PAGING_PARAMS = [WORKER_JOB_PARAMS.offset] as const;

/** The state tabs after All, with no counts: nothing counts one key's jobs per state. */
function stateTabs(ts: StateText) {
  return JOB_STATES.map((state) => ({
    value: state,
    label: stateLabel(ts, state),
    title: stateHint(ts, state),
  }));
}

/** Props of {@link WorkerJobsCard}. */
export interface WorkerJobsCardProps {
  /** The queue the key's workers consume: the jobs listed are this queue's. */
  queue: string;
  /** The stable key whose jobs are listed: every instance's, not one incarnation's. */
  workerKey: string;
}

/**
 * The jobs whose **last** attempt a worker key ran
 * (`GET /queues/:queue/jobs?workerKey=<key>`), with the queue table's state
 * tabs, filters, rows and pager, over a `finishedOn` range that defaults to
 * the last 24 hours.
 *
 * Shown only where the backend records attribution
 * (`features.jobAttribution`): an API without it refuses the filters, so
 * nothing is read then. It needs `jobs.list` on the queue's answer. A key
 * holding a comma cannot be sent as one filter value (the API splits values
 * at commas), so for one the card says so instead of listing another key's
 * jobs.
 */
export function WorkerJobsCard({ queue, workerKey }: WorkerJobsCardProps) {
  const t = useText(WORKER_CARDS_TEXT);
  const attribution = useFeature("jobAttribution");
  const canList = useCan("jobs.list");
  return (
    <Card title={t("jobsTitle")}>
      <div data-testid="worker-jobs">
        {!attribution ? (
          <div data-testid="worker-jobs-unrecorded">
            <EmptyState
              title={t("jobsUnrecordedTitle")}
              description={t("jobsUnrecordedDescription")}
            />
          </div>
        ) : !canList ? (
          <div data-testid="worker-jobs-hidden">
            <EmptyState
              title={t("jobsHiddenTitle")}
              description={t("jobsHiddenDescription")}
            />
          </div>
        ) : !isSendableFilterValue(workerKey) ? (
          <div data-testid="worker-jobs-unfilterable">
            <EmptyState
              title={t("jobsUnfilterableTitle")}
              description={t("jobsUnfilterableDescription")}
            />
          </div>
        ) : (
          <WorkerJobsList
            queue={queue}
            workerKey={workerKey}
          />
        )}
      </div>
    </Card>
  );
}

/** The list itself, once the card has decided it may read. */
function WorkerJobsList({ queue, workerKey }: WorkerJobsCardProps) {
  const t = useText(WORKER_CARDS_TEXT);
  const ts = useText(STATE_TEXT);
  const api = useApiClient();
  const meta = useMeta();
  // The tabs: All, named in the locale shown, then a tab per state.
  const tabs = useMemo(
    () => [
      { value: ALL_STATES as StateTab, label: t("jobsAll") },
      ...stateTabs(ts),
    ],
    [t, ts],
  );
  // The job screen is routed with the Queues nav entry, which the untargeted
  // map decided; without it an id is plain text rather than a dead link.
  const linkJobs = useUntargetedCanFn()("queues.list");
  const [params, update] = useUrlParams();
  const tab = useUrlTab<StateTab>(WORKER_JOB_PARAMS.state, tabs, ALL_STATES);
  const filters = readWorkerJobFilters(params, tab, workerKey, meta.limits);
  const range = readFinishedRange(params.get(WORKER_JOB_PARAMS.finished));
  const ranged = rangeApplies(tab);

  const jobs = useQuery({
    queryKey: queueKeys.jobs(queue, filters),
    queryFn: ({ signal }) =>
      listJobs(api, queue, filters, signal, {
        attribution: meta.features.jobAttribution,
        // Newest added first on every tab where the backend sorts by
        // `createdAt`; otherwise no `sort` (the API would refuse it).
        createdOrder: meta.features.addedByState,
      }),
    // No queue event reaches this page, so it polls at the base interval.
    refetchInterval: refreshInterval("jobs"),
    placeholderData: keepPreviousData,
  });

  const setRange = (next: TimeRange) =>
    update({
      [WORKER_JOB_PARAMS.finished]: writeFinishedRange(next),
      [WORKER_JOB_PARAMS.offset]: null,
    });
  const selectionKey = JSON.stringify([
    filters.state,
    filters.order,
    filters.names,
    filters.search,
    ranged ? params.get(WORKER_JOB_PARAMS.finished) : null,
  ]);

  return (
    <section
      className="jobs-section"
      aria-label={t("jobsSection")}
    >
      <p
        className="muted"
        data-testid="worker-jobs-last-attempt"
      >
        {t("jobsLastAttempt")}
      </p>
      <UrlTabs
        tabs={tabs}
        param={WORKER_JOB_PARAMS.state}
        defaultValue={ALL_STATES}
        resetParams={PAGING_PARAMS}
        label={t("jobsStates")}
      />
      {ranged ? (
        <div data-testid="worker-jobs-range">
          <RangePicker
            range={range}
            onChange={setRange}
            label={t("jobsRange")}
            maxSpan={null}
          />
          <p className="muted">
            {t(tab === ALL_STATES ? "jobsFinishedAll" : "jobsFinished", {
              range: describeRange(range),
            })}
          </p>
        </div>
      ) : (
        <p
          className="muted"
          data-testid="worker-jobs-no-range"
        >
          {filters.state === null
            ? t("jobsNoRangeThese")
            : t("jobsNoRange", { state: stateLabel(ts, filters.state) })}
        </p>
      )}
      <JobFiltersBar
        key={`${params.get(WORKER_JOB_PARAMS.name) ?? ""}|${filters.search}`}
        filters={filters}
        searchIndexed={meta.features.search}
        onApply={(patch) =>
          update({
            [WORKER_JOB_PARAMS.name]: patch.name,
            [WORKER_JOB_PARAMS.search]: patch.search,
            [WORKER_JOB_PARAMS.offset]: null,
          })
        }
        onOrder={(order) =>
          update({
            [WORKER_JOB_PARAMS.order]: order === "asc" ? "asc" : null,
            [WORKER_JOB_PARAMS.offset]: null,
          })
        }
      />
      {jobs.isPending ? (
        <Spinner
          label={t("jobsLoading")}
          showLabel
        />
      ) : jobs.isError ? (
        <ErrorView
          error={jobs.error}
          title={t("jobsError")}
          onRetry={() => void jobs.refetch()}
        />
      ) : (
        <>
          <JobRows
            key={selectionKey}
            queue={queue}
            items={jobs.data.items}
            label={t("jobsTable", { key: workerKey })}
            linkJobs={linkJobs}
            processedBy={false}
            empty={
              <div data-testid="worker-jobs-empty">
                <EmptyState
                  title={t("jobsEmptyTitle")}
                  description={t("jobsEmptyDescription")}
                />
              </div>
            }
          />
          <Pager
            label={t("jobsPages")}
            offset={filters.offset}
            limit={filters.limit}
            itemCount={jobs.data.items.length}
            hasMore={jobs.data.page.hasMore}
            maxPageSize={meta.limits.maxPageSize}
            disabled={jobs.isFetching && jobs.isPlaceholderData}
            onChange={(next) =>
              update({
                [WORKER_JOB_PARAMS.offset]:
                  next.offset > 0 ? String(next.offset) : null,
                [WORKER_JOB_PARAMS.limit]: String(next.limit),
              })
            }
          />
        </>
      )}
    </section>
  );
}
