import type { ReactNode } from "react";
import type { QueueLimitsDto } from "../../api/types";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { JOB_STATES } from "../../api/contract";
import { getQueue, getQueueCounts, queueKeys } from "../../api/queues";
import { getSummonStatus, summonKeys } from "../../api/summon";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { PageHeader } from "../../../kit/components/PageHeader";
import { RelativeTime } from "../../components/RelativeTime";
import { Spinner } from "../../../kit/components/Spinner";
import { UrlTabs } from "../../../kit/components/Tabs";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { useUrlTab } from "../../../kit/hooks/useUrlTab";
import { useCan, useMeta, usePermissionsSettled } from "../../meta/hooks";
import { Link } from "../../router";
import { useParams } from "../../routing";
import { AddFlowDialog, AddJobDialog } from "../job";
import { JobDefaultsPanel } from "../lazy";
import { canAddJobs, useCanMutate } from "./gating";
import { JobsTable } from "./JobsTable";
import { useQueueLive, useRefreshInterval } from "./live";
import { DemandPanel } from "./panels/DemandPanel";
import { useJobDefaultsGate } from "./panels/jobDefaultsGate";
import { LimitsPanel } from "./panels/LimitsPanel";
import { RepeatablesPanel } from "./panels/RepeatablesPanel";
import { SummonPanel } from "./panels/SummonPanel";
import { ThroughputPanel } from "./panels/ThroughputPanel";
import { WorkersPanel } from "./panels/WorkersPanel";
import { QueueActions } from "./QueueActions";
import { QUEUE_TEXT } from "./text";

/** A panel below the jobs table. */
export type PanelId =
  | "limits"
  | "job-defaults"
  | "workers"
  | "demand"
  | "summon"
  | "throughput"
  | "repeatables";

/** A message tag that renders as the relative time of `value` (ms since the epoch), ignoring its content. */
function relativeTimeTag(value: number): (children: ReactNode) => ReactNode {
  return () => <RelativeTime value={value} />;
}

/** `/queues/:queue`: header and actions, the jobs table, and the panels. */
export function QueueScreen() {
  const { queue = "" } = useParams<{ queue: string }>();
  const api = useApiClient();
  const meta = useMeta();
  const t = useText(QUEUE_TEXT);
  const canRead = useCan("queues.read");
  const canListJobs = useCan("jobs.list");
  const canAddAction = useCan("jobs.add");
  const canRepeatables = useCan("repeatables.list");
  const settled = usePermissionsSettled();
  const detailInterval = useRefreshInterval("detail");
  const countsInterval = useRefreshInterval("counts");
  // Subscribes once the queue's own permissions have answered, and only
  // while its detail is readable.
  useQueueLive(queue, {
    enabled: canRead && settled,
    jobs: canListJobs,
    repeatables: canRepeatables,
  });
  const [adding, setAdding] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [addingFlow, setAddingFlow] = useState(false);
  const addFlowButtonRef = useRef<HTMLButtonElement>(null);

  const detail = useQuery({
    queryKey: queueKeys.detail(queue),
    queryFn: ({ signal }) => getQueue(api, queue, signal),
    refetchInterval: detailInterval,
    enabled: canRead,
  });
  const counts = useQuery({
    queryKey: queueKeys.counts(queue),
    queryFn: ({ signal }) => getQueueCounts(api, queue, signal),
    refetchInterval: countsInterval,
    enabled: canRead,
  });

  if (canRead && detail.isError && !detail.data) {
    return (
      <div className="screen">
        <ErrorView
          headingLevel={1}
          error={detail.error}
          title={t("loadError", { queue })}
          onRetry={() => void detail.refetch()}
        />
      </div>
    );
  }

  const canAdd = canAddJobs(meta, canAddAction);
  // `features.addFlow` is the backend's capability alone: `jobs.add` (opt-in,
  // pruned under readOnly) is what `canAddJobs` checks.
  const canAddFlow = canAdd && meta.features.addFlow;
  const total = counts.data
    ? JOB_STATES.reduce((sum, state) => sum + counts.data[state], 0)
    : detail.data?.total;

  return (
    <div
      className="screen queue-screen"
      data-testid="queue-screen"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="queues"
            to="/queues"
          >
            {t("breadcrumb")}
          </Link>,
        ]}
        title={queue}
        badges={
          <>
            {detail.data?.paused && <Badge tone="warning">{t("paused")}</Badge>}
            {total !== undefined && (
              <span
                className="queue-total"
                data-testid="queue-total"
              >
                {t("total", { total })}
              </span>
            )}
            {counts.dataUpdatedAt > 0 && (
              <span className="muted queue-updated">
                {t.rich("updated", {
                  time: relativeTimeTag(counts.dataUpdatedAt),
                })}
              </span>
            )}
          </>
        }
        actions={
          <div className="queue-toolbar">
            {canAdd && (
              <Button
                ref={addButtonRef}
                variant="primary"
                onClick={() => setAdding(true)}
              >
                {t("addJob")}
              </Button>
            )}
            {canAddFlow && (
              <Button
                ref={addFlowButtonRef}
                onClick={() => setAddingFlow(true)}
              >
                {t("addFlow")}
              </Button>
            )}
            <QueueActions
              queue={queue}
              paused={detail.data?.paused}
            />
          </div>
        }
      />
      {canAdd && (
        <AddJobDialog
          queue={queue}
          open={adding}
          onClose={() => {
            setAdding(false);
            addButtonRef.current?.focus();
          }}
        />
      )}
      {canAddFlow && addingFlow && (
        <AddFlowDialog
          queue={queue}
          open
          onClose={() => {
            setAddingFlow(false);
            addFlowButtonRef.current?.focus();
          }}
        />
      )}
      {canListJobs ? (
        <Card title={t("jobs")}>
          <JobsTable
            queue={queue}
            counts={counts.data}
          />
        </Card>
      ) : (
        <EmptyState
          title={t("jobsHiddenTitle")}
          description={t("jobsHiddenDescription")}
        />
      )}
      <QueuePanels
        queue={queue}
        limits={detail.data ? detail.data.limits : undefined}
        detailLoading={canRead && detail.isPending}
      />
    </div>
  );
}

/** Props of {@link QueuePanels}. */
interface QueuePanelsProps {
  /** The queue. */
  queue: string;
  /** `QueueDetailDto.limits`: `undefined` when the backend cannot store limits (the key is absent) or the detail is not loaded. */
  limits: QueueLimitsDto | null | undefined;
  /** Whether the detail is still loading (the limits panel waits for it). */
  detailLoading: boolean;
}

/** The panels the backend and the caller allow; a pruned one is absent, not disabled. */
function QueuePanels({ queue, limits, detailLoading }: QueuePanelsProps) {
  const meta = useMeta();
  const canMutate = useCanMutate();
  const canWorkers = useCan("workers.list");
  const canRead = useCan("queues.read");
  const canMetrics = useCan("metrics.read");
  const canRepeatables = useCan("repeatables.list");
  const jobDefaults = useJobDefaultsGate();
  const api = useApiClient();
  const t = useText(QUEUE_TEXT);
  // `/meta` says nothing about summoning: the status read itself decides. A
  // queue with no summoning reads as `null` (`configured: false`, or 409
  // `SUMMON_NOT_CONFIGURED` from @bunnery/jobs 3.2 and earlier) and gets no tab;
  // the panel reuses this read.
  const summon = useQuery({
    queryKey: summonKeys.status(api, queue),
    queryFn: ({ signal }) => getSummonStatus(api, queue, signal),
    enabled: canRead,
    retry: false,
  });

  const panels: { value: PanelId; label: string; render: () => ReactNode }[] =
    [];
  if (meta.features.limits && (limits !== undefined || detailLoading)) {
    panels.push({
      value: "limits",
      label: t("panelLimits"),
      render: () =>
        limits === undefined ? (
          <Spinner
            label={t("loadingLimits")}
            showLabel
          />
        ) : (
          <LimitsPanel
            queue={queue}
            limits={limits}
            editable={canMutate("queues.limits")}
          />
        ),
    });
  }
  if (jobDefaults.shown) {
    panels.push({
      value: "job-defaults",
      label: t("panelJobDefaults"),
      render: () => (
        <JobDefaultsPanel
          queue={queue}
          canEdit={jobDefaults.canEdit}
          canApply={jobDefaults.canApply}
        />
      ),
    });
  }
  if (meta.features.workers && canWorkers) {
    panels.push({
      value: "workers",
      label: t("panelWorkers"),
      render: () => <WorkersPanel queue={queue} />,
    });
  }
  // Every backend serves it (`features.demand` is false only in `runner`
  // mode); whether its figures are exact is in each answer.
  if (meta.features.demand && canRead) {
    panels.push({
      value: "demand",
      label: t("panelDemand"),
      render: () => <DemandPanel queue={queue} />,
    });
  }
  // Shown once it answered with a status, and on a failure other than "no
  // summoner here", which the panel then explains.
  if (canRead && (summon.isError || (summon.data ?? null) !== null)) {
    panels.push({
      value: "summon",
      label: t("panelSummon"),
      render: () => <SummonPanel queue={queue} />,
    });
  }
  if (meta.features.throughput && canMetrics) {
    panels.push({
      value: "throughput",
      label: t("panelThroughput"),
      render: () => <ThroughputPanel queue={queue} />,
    });
  }
  if (canRepeatables) {
    panels.push({
      value: "repeatables",
      label: t("panelRepeatables"),
      render: () => (
        <RepeatablesPanel
          queue={queue}
          canRemove={canMutate("repeatables.remove")}
          canDisable={canMutate("repeatables.disable")}
          canEnable={canMutate("repeatables.enable")}
          canEdit={canMutate("repeatables.update")}
        />
      ),
    });
  }
  const first = panels[0]?.value ?? "limits";
  const selected = useUrlTab<PanelId>("panel", panels, first);
  if (panels.length === 0) {
    return null;
  }
  const current = panels.find((panel) => panel.value === selected) ?? panels[0];
  return (
    <Card
      title={t("details")}
      className="queue-panels"
    >
      <UrlTabs
        tabs={panels.map(({ value, label }) => ({ value, label }))}
        param="panel"
        defaultValue={first}
        label={t("detailsTabs")}
      >
        {current.render()}
      </UrlTabs>
    </Card>
  );
}
