import { useQuery } from "@tanstack/react-query";
import { listQueueWorkers, queueKeys } from "../../../api/queues";
import { EmptyState } from "../../../../kit/components/EmptyState";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { Spinner } from "../../../../kit/components/Spinner";
import { useText } from "../../../../kit/i18n";
import { useApiClient } from "../../../context";
import { useCan } from "../../../meta/hooks";
import { useQueueWorkersLive } from "../../workers/live";
import { useWorkerPagesRouted } from "../../workers/routed";
import { sweepWarning } from "../../workers/sweeps";
import { WorkerTable } from "../../workers/WorkerTable";
import { useRefreshInterval } from "../live";
import { WORKERS_PANEL_TEXT } from "./text";

/**
 * Workers per page in a queue's panel.
 *
 * The same 25 as a server's section on the Workers page: it is the same kind
 * of list — live workers, one row each — so it pages the same way wherever it
 * is read. One queue rarely has that many workers, so the panel usually shows
 * no pager.
 */
const WORKER_PAGE_SIZE = 25;

/** Props of {@link WorkersPanel}. */
export interface WorkersPanelProps {
  /** The queue whose live workers are listed. */
  queue: string;
}

/** `GET /queues/:queue/workers`: live workers, with host/pid when the API exposes them. */
export function WorkersPanel({ queue }: WorkersPanelProps) {
  const api = useApiClient();
  const refetchInterval = useRefreshInterval("workers");
  // The server authorizes a worker event as its queue's, so the subscription
  // follows the same permission the queue screen's own subscription does.
  useQueueWorkersLive(queue, useCan("queues.read"));
  const linkKeys = useWorkerPagesRouted();
  const t = useText(WORKERS_PANEL_TEXT);
  const workers = useQuery({
    queryKey: queueKeys.workers(queue),
    queryFn: ({ signal }) => listQueueWorkers(api, queue, signal),
    refetchInterval,
  });
  if (workers.isPending) {
    return (
      <Spinner
        label={t("loading")}
        showLabel
      />
    );
  }
  if (workers.isError) {
    return (
      <ProblemBanner
        error={workers.error}
        title={t("loadFailed")}
        onRetry={() => void workers.refetch()}
      />
    );
  }
  const items = workers.data.items;
  if (items.length === 0) {
    return (
      <EmptyState
        title={t("emptyTitle")}
        description={t("emptyDescription")}
      />
    );
  }
  // A queue's panel names the queue already; hosts show when the API exposes them.
  const showHost = items.some(
    (worker) => worker.host !== undefined || worker.pid !== undefined,
  );
  const untidy = sweepWarning(items);
  return (
    <>
      {untidy && (
        <p
          className="workers-sweep-note"
          role="note"
          data-testid="sweep-warning"
          data-uncertain={untidy.uncertain ? "true" : "false"}
        >
          {untidy.message}
        </p>
      )}
      <WorkerTable
        workers={items}
        label={t("tableLabel", { queue })}
        showQueue={false}
        showHost={showHost}
        linkKeys={linkKeys}
        pageSize={WORKER_PAGE_SIZE}
      />
    </>
  );
}
