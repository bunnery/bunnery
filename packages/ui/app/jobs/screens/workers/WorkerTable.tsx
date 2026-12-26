import type { WorkerState } from "../../api/contract";
import type { WorkerDto } from "../../api/types";
import type { BadgeTone } from "../../../kit/components/Badge";
import { queuePath } from "../../api/queues";
import { isStale, workerPath, workerState } from "../../api/workers";
import { Badge } from "../../../kit/components/Badge";
import { Pager } from "../../../kit/components/Pager";
import { RelativeTime } from "../../components/RelativeTime";
import { Table } from "../../../kit/components/Table";
import { useClientPage } from "../../../kit/components/useClientPage";
import type { Text } from "../../../kit/i18n";
import { useFormat, useText } from "../../../kit/i18n";
import { Link } from "../../router";
import { WorkerActions } from "./actions";
import {
  explainsBlock,
  useCanControlWorkers,
  workerActionGates,
} from "./actions/gating";
import {
  summonBadgeLabel,
  summonHint,
  summonUnitHint,
  summonUnitLabel,
} from "./summon";
import {
  healthHint,
  healthLabel,
  healthReasonText,
  healthTone,
  remoteHealthOf,
  targetBadgeLabel,
  targetHint,
} from "./target";
import { WORKER_STATE_LABEL_KEYS, WORKER_TABLE_TEXT } from "./text";

/**
 * The one worker table, shared by the Workers screen (grouped by server) and
 * the queue screen's Workers panel, so a worker looks and behaves the same
 * wherever it is listed — controls included.
 */

/** How each state shows: its tone, and its tooltip's key (its name's is {@link WORKER_STATE_LABEL_KEYS}). */
const STATE_BADGE: Readonly<
  Record<
    WorkerState,
    { tone: BadgeTone; hint: keyof (typeof WORKER_TABLE_TEXT)["messages"] }
  >
> = {
  running: { tone: "success", hint: "hintRunning" },
  paused: { tone: "warning", hint: "hintPaused" },
  stopping: { tone: "neutral", hint: "hintStopping" },
  stopped: { tone: "neutral", hint: "hintStopped" },
  restarting: { tone: "accent", hint: "hintRestarting" },
};

/** Props of {@link WorkerTable}. */
export interface WorkerTableProps {
  /** The workers to list, already ordered. */
  workers: readonly WorkerDto[];
  /** The table's accessible name, e.g. `Workers of emails`. */
  label: string;
  /** Whether to show the queue column (the Workers screen spans queues; a queue's panel does not). Defaults to `true`. */
  showQueue?: boolean;
  /** Whether a queue name links to its screen (`queues.list`). Defaults to `false`. */
  linkQueues?: boolean;
  /** Whether to show the host and pid columns (a server's group already names them). Defaults to `false`. */
  showHost?: boolean;
  /**
   * Whether a worker's stable key links to its worker page
   * (`/workers/:queue/:key`) — pass `useWorkerPagesRouted()`. Every instance
   * of a key links to the same page; a worker reporting no `key` gets no
   * link. Defaults to `false` (the worker page itself lists one key).
   */
  linkKeys?: boolean;
  /**
   * Whether to offer the Memory column (the Workers page and a worker page's
   * Instances table ask for it; a queue's Workers panel is a narrow control
   * surface and does not). Asking for it is not enough: like the counters, the
   * column exists only when some worker here reports `rssBytes`. Defaults to
   * `false`.
   */
  showMemory?: boolean;
  /**
   * Rows per page, and a pager under the table once the workers outnumber it.
   * Omitted (the default), every worker is a row and there is no pager.
   *
   * **Paging is the table's, not the caller's**, although the caller chooses
   * the size: which columns exist — Memory, Completed/Failed, Actions — is
   * decided from the workers this table was given, so a caller that sliced the
   * rows itself would make a column appear on one page and vanish on the next.
   * The columns are decided over every row; only the rows are cut.
   */
  pageSize?: number;
}

/** A heartbeat round trip's format: a sub-millisecond sample keeps its decimal. */
const RTT_FORMAT: Intl.NumberFormatOptions = { maximumFractionDigits: 1 };

/**
 * The tooltip for a worker's Heartbeat cell, or `undefined` when it reports
 * no round trip (an older worker, and every worker's first report).
 *
 * It is the *previous* write's sample — a write cannot time itself — and it
 * measures the driver round trip, so it is worded to be mistaken for neither
 * an average nor a network ping.
 */
function heartbeatHint(
  worker: WorkerDto,
  t: Text<(typeof WORKER_TABLE_TEXT)["messages"]>,
  f: ReturnType<typeof useFormat>,
): string | undefined {
  const rtt = worker.heartbeatRttMs;
  if (rtt === undefined) {
    return undefined;
  }
  return t("heartbeatHint", { rtt: f.number(rtt, RTT_FORMAT) });
}

/**
 * A worker's state, plus a note when its record has lapsed, and where its
 * attempts run.
 *
 * The target is a badge here rather than a column of its own because of what
 * it must do when it is **absent**: a worker too old to report it has said
 * nothing, and this table says nothing either — no badge, never "In process"
 * (the default, which would mislabel every worker not yet upgraded). A column
 * would have to put something in that row's cell: this table's columns show
 * an absent field as a "—" explained as predating it (Completed, Memory),
 * which for the target belongs on the worker page's Target card, or an
 * unexplained blank. The State cell's other badges already follow the
 * present-or-nothing rule, and a badge costs a queue's narrow Workers panel no
 * column. It sits after them, in the neutral tone, and its tooltip says it is
 * how the worker was built, so it does not read as a condition.
 *
 * A remote worker whose executor is not healthy gets a health badge right
 * after the target, toned by its state, its reason on hover. A healthy one
 * gets none: every executor that is working would otherwise add a green
 * badge to its row, and the Target card on the worker page says it anyway.
 *
 * A summoned worker's badge comes last, under the same present-or-nothing
 * rule: a worker with no `summon` was not summoned or is too old to say, so
 * it shows nothing rather than a "not summoned" it never claimed. It names
 * the summoner's kind when there is one, and its tooltip gives what the
 * summoner requested, called a request. A worker in a summon group's shared
 * unit (`summon.group`) gets a second neutral badge right after it, "Unit of
 * <group>"; one summoned for a single queue gets none.
 *
 * The state badge carries `data-testid="worker-state"`, so a test or example
 * reads the state by name. Picking it by position would silently read
 * whichever badge a later change put first.
 */
function StateCell({ worker }: { worker: WorkerDto }) {
  const t = useText(WORKER_TABLE_TEXT);
  const state = workerState(worker);
  const badge = STATE_BADGE[state];
  const remoteHealth = remoteHealthOf(worker);
  return (
    <>
      <Badge
        tone={badge.tone}
        title={t(badge.hint)}
        testId="worker-state"
      >
        {t(WORKER_STATE_LABEL_KEYS[state])}
      </Badge>{" "}
      {worker.control?.pending === true && (
        <Badge
          tone="accent"
          title={t("changePendingHint")}
        >
          {t("changePending")}
        </Badge>
      )}{" "}
      {isStale(worker) && (
        <Badge
          tone="danger"
          title={t("notReportingHint")}
        >
          {t("notReporting")}
        </Badge>
      )}{" "}
      {worker.target !== undefined && (
        <Badge
          className="worker-target"
          title={targetHint(worker.target)}
        >
          <span className="visually-hidden">{t("runsIn")} </span>
          {targetBadgeLabel(worker.target)}
        </Badge>
      )}{" "}
      {remoteHealth !== undefined && remoteHealth.state !== "healthy" && (
        <Badge
          tone={healthTone(remoteHealth.state)}
          title={
            remoteHealth.reason === undefined
              ? healthHint(remoteHealth.state)
              : `${healthHint(remoteHealth.state)} ${healthReasonText(remoteHealth.reason)}`
          }
          testId="worker-remote-health"
        >
          <span className="visually-hidden">{t("executor")} </span>
          {healthLabel(remoteHealth.state)}
        </Badge>
      )}{" "}
      {worker.summon !== undefined && (
        <Badge
          className="worker-summon"
          title={summonHint(worker.summon)}
          testId="worker-summon-badge"
        >
          {summonBadgeLabel(worker.summon)}
        </Badge>
      )}{" "}
      {worker.summon?.group !== undefined && (
        <Badge
          className="worker-summon"
          title={summonUnitHint(worker.summon.group)}
          testId="worker-summon-unit"
        >
          {summonUnitLabel(worker.summon.group)}
        </Badge>
      )}
    </>
  );
}

/**
 * One of a worker's cumulative counters, or a muted dash when it reports none.
 *
 * **Absent is not zero.** A worker older than the counters reports neither
 * field; showing `0` would claim it did nothing. The figure is per
 * incarnation — a restart starts it again — which the column header says.
 */
function CounterCell({
  value,
}: {
  /** `WorkerDto.completed` or `.failed`: absent on a worker that does not report it. */
  value: number | undefined;
}) {
  const t = useText(WORKER_TABLE_TEXT);
  const f = useFormat();
  return (
    <td className="num">
      {value === undefined ? (
        <span
          className="muted"
          title={t("countsNotReported")}
        >
          —
        </span>
      ) : (
        f.number(value)
      )}
    </td>
  );
}

/**
 * The memory of the process a worker runs in, or a muted dash when it reports
 * none.
 *
 * **Absent is not zero**, as in {@link CounterCell}: a worker older than the
 * field reports nothing, and `0 B` would claim an empty process. The figure is
 * the *process's* — every worker in one process repeats it — which the column
 * header says.
 */
function MemoryCell({
  value,
}: {
  /** `WorkerDto.rssBytes`: absent on a worker that does not report it. */
  value: number | undefined;
}) {
  const t = useText(WORKER_TABLE_TEXT);
  const f = useFormat();
  return (
    <td className="num">
      {value === undefined ? (
        <span
          className="muted"
          title={t("memoryNotReported")}
        >
          —
        </span>
      ) : (
        f.bytes(value)
      )}
    </td>
  );
}

/**
 * Live workers: id, queue, state (with where its attempts run, when it says),
 * load, what this incarnation completed and failed, its process's memory, the
 * times it reported, and its actions.
 */
export function WorkerTable({
  workers,
  label,
  showQueue = true,
  linkQueues = false,
  showHost = false,
  linkKeys = false,
  showMemory: offerMemory = false,
  pageSize,
}: WorkerTableProps) {
  const t = useText(WORKER_TABLE_TEXT);
  const f = useFormat();
  const canMutate = useCanControlWorkers();
  const page = useClientPage(workers, pageSize ?? null);
  // Asked for, and reported by somebody: the figure rides the heartbeat, so it
  // costs no read, but a table of workers that predate it would be a column of
  // dashes.
  const showMemory =
    offerMemory && workers.some((worker) => worker.rssBytes !== undefined);
  // The counters ride the heartbeat, so they cost no read; the columns exist
  // only when some worker here reports them, and an older worker that does
  // not shows a dash rather than a zero it never claimed.
  const showCounts = workers.some(
    (worker) => worker.completed !== undefined || worker.failed !== undefined,
  );
  // The actions column exists only when some worker here offers something,
  // or says why it offers nothing: a caller with no worker mutations sees the
  // table it saw before.
  const showActions = workers.some((worker) => {
    const gates = workerActionGates(worker, canMutate);
    return (
      gates.pause ||
      gates.resume ||
      gates.stop ||
      gates.start ||
      gates.configure ||
      explainsBlock(gates, canMutate)
    );
  });
  return (
    <>
      <Table label={label}>
        <thead>
          <tr>
            <th scope="col">{t("worker")}</th>
            {showQueue && <th scope="col">{t("queue")}</th>}
            {showHost && (
              <th
                scope="col"
                data-priority="2"
              >
                {t("host")}
              </th>
            )}
            {showHost && (
              <th
                scope="col"
                className="num"
                data-priority="3"
              >
                {t("pid")}
              </th>
            )}
            <th scope="col">{t("state")}</th>
            <th
              scope="col"
              className="num"
            >
              {t("activeConcurrency")}
            </th>
            {showCounts && (
              <th
                scope="col"
                className="num"
                data-priority="3"
                title={t("completedHint")}
              >
                {t("completed")}
              </th>
            )}
            {showCounts && (
              <th
                scope="col"
                className="num"
                data-priority="3"
                title={t("failedHint")}
              >
                {t("failed")}
              </th>
            )}
            {showMemory && (
              <th
                scope="col"
                className="num"
                data-priority="3"
                title={t("memoryHint")}
              >
                {t("memory")}
              </th>
            )}
            <th
              scope="col"
              data-priority="3"
            >
              {t("started")}
            </th>
            <th
              scope="col"
              data-priority="2"
            >
              {t("heartbeat")}
            </th>
            {showActions && <th scope="col">{t("actions")}</th>}
          </tr>
        </thead>
        <tbody>
          {page.rows.map((worker) => (
            <tr
              key={`${worker.queue}/${worker.id}`}
              data-testid={`worker-row-${worker.id}`}
            >
              <th
                scope="row"
                className="worker-id"
              >
                <code title={worker.id}>{worker.id}</code>
                {linkKeys && worker.key !== undefined && (
                  <div className="worker-key">
                    <Link
                      to={workerPath(worker.queue, worker.key)}
                      title={t("keyLink", { key: worker.key })}
                      data-testid={`worker-key-link-${worker.id}`}
                    >
                      {worker.key}
                    </Link>
                  </div>
                )}
              </th>
              {showQueue && (
                <td>
                  {linkQueues ? (
                    <Link to={queuePath(worker.queue)}>{worker.queue}</Link>
                  ) : (
                    worker.queue
                  )}
                </td>
              )}
              {showHost && (
                <td
                  className="worker-host"
                  title={worker.host}
                >
                  {worker.host ?? "—"}
                </td>
              )}
              {showHost && <td className="num">{worker.pid ?? "—"}</td>}
              <td>
                <StateCell worker={worker} />
              </td>
              <td className="num">
                {f.number(worker.active)} / {f.number(worker.concurrency)}
              </td>
              {showCounts && <CounterCell value={worker.completed} />}
              {showCounts && <CounterCell value={worker.failed} />}
              {showMemory && <MemoryCell value={worker.rssBytes} />}
              <td>
                <RelativeTime value={worker.startedAt} />
              </td>
              <td>
                <RelativeTime
                  value={worker.heartbeatAt}
                  hint={heartbeatHint(worker, t, f)}
                />
              </td>
              {showActions && (
                <td>
                  <WorkerActions worker={worker} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {page.paged && (
        <Pager
          label={t("pages", { label })}
          offset={page.offset}
          limit={page.limit}
          total={page.total}
          itemCount={page.rows.length}
          onChange={page.onChange}
        />
      )}
    </>
  );
}
