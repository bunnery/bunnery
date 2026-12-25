import type { WorkerDto, WorkerTargetInfoDto } from "../../api/types";
import type { ContainerPoolDto, RemoteHealth, TargetGroup } from "./target";
import { Badge } from "../../../kit/components/Badge";
import { Card } from "../../../kit/components/Card";
import { KeyValue } from "../../../kit/components/KeyValue";
import { Table } from "../../../kit/components/Table";
import type { Text } from "../../../kit/i18n";
import { useText } from "../../../kit/i18n";
import { RelativeTime } from "../../components/RelativeTime";
import { displayText } from "../../format";
import {
  groupTargets,
  healthHint,
  healthLabel,
  healthReasonText,
  healthTone,
  processorLabel,
  sumPools,
  targetKindHint,
  targetKindLabel,
} from "./target";
import { WORKER_TARGET_TEXT } from "./text";

/** How many instance ids a row of the mixed-targets table names before counting the rest. */
const NAMED_INSTANCES = 5;

/** Props of {@link WorkerTargetCard}. */
export interface WorkerTargetCardProps {
  /** The stable key, for the mixed-targets table's accessible name. */
  workerKey: string;
  /** The key's live instances, as the Instances card lists them. */
  instances: readonly WorkerDto[];
}

/** A muted dash for a worker that reports no target, explained on hover. */
function Unknown({ testId }: { testId?: string }) {
  const t = useText(WORKER_TARGET_TEXT);
  return (
    <span
      className="muted"
      title={t("notReported")}
      data-testid={testId}
    >
      —
    </span>
  );
}

/** How a container target uses its containers: its messages in {@link WORKER_TARGET_TEXT}. */
const REUSE_KEYS = {
  never: { label: "reuseNeverLabel", hint: "reuseNeverHint" },
  worker: { label: "reuseWorkerLabel", hint: "reuseWorkerHint" },
} as const satisfies Readonly<
  Record<
    ContainerPoolDto["reuse"],
    {
      label: keyof typeof WORKER_TARGET_TEXT.messages;
      hint: keyof typeof WORKER_TARGET_TEXT.messages;
    }
  >
>;

/** The pool's counts in one line: what waits, what starts, what runs, and how many were started. */
function PoolCounts({
  pool,
}: {
  /** The pool, added up over the instances that report one. */
  pool: ContainerPoolDto & { instances: number };
}) {
  const t = useText(WORKER_TARGET_TEXT);
  const counts = { busy: pool.busy, idle: pool.idle, starting: pool.starting };
  return (
    <span data-testid="worker-target-pool">
      {pool.starting > 0
        ? t("poolCountsStarting", counts)
        : t("poolCounts", counts)}
      <span className="muted">
        {" "}
        {pool.instances > 1
          ? t("poolStartedAcross", {
              started: pool.started,
              instances: pool.instances,
            })
          : t("poolStarted", { started: pool.started })}
      </span>
    </span>
  );
}

/** One target as label/value rows: where it runs, what it runs, and what the API sent besides. */
function TargetFacts({
  target,
  instances,
}: {
  /** The target every instance reports, or `undefined` when none reports one. */
  target: WorkerTargetInfoDto | undefined;
  /** The instances that report it, whose pool counts are added up. */
  instances: readonly WorkerDto[];
}) {
  const t = useText(WORKER_TARGET_TEXT);
  if (target === undefined) {
    return (
      <KeyValue
        items={[
          {
            label: t("runsIn"),
            value: <Unknown testId="worker-target-kind" />,
            hint: (
              <span data-testid="worker-target-predates">{t("predates")}</span>
            ),
          },
        ]}
      />
    );
  }
  const pool = sumPools(instances);
  return (
    <KeyValue
      items={[
        {
          label: t("runsIn"),
          value: (
            <span data-testid="worker-target-kind">
              {targetKindLabel(target.kind)}
            </span>
          ),
          hint: targetKindHint(target.kind),
        },
        {
          label: t("processor"),
          value: (
            <span data-testid="worker-target-processor">
              {processorLabel(target.processor)}
            </span>
          ),
        },
        // Only a custom target carries a name.
        target.name !== undefined && {
          label: t("name"),
          value: (
            <code data-testid="worker-target-name">
              {displayText(target.name)}
            </code>
          ),
        },
        // Only when the API sent it (`serialize.exposeProcessorFiles`):
        // nothing hints at a path it withheld.
        target.file !== undefined && {
          label: t("file"),
          value: (
            <code
              className="worker-target-file"
              data-testid="worker-target-file"
            >
              {displayText(target.file)}
            </code>
          ),
        },
        target.container !== undefined && {
          label: t("image"),
          value: (
            <code
              className="worker-target-image"
              data-testid="worker-target-image"
            >
              {displayText(target.container.image)}
            </code>
          ),
        },
        target.container?.runtime !== undefined && {
          label: t("runtime"),
          value: (
            <code data-testid="worker-target-runtime">
              {displayText(target.container.runtime)}
            </code>
          ),
        },
        target.container !== undefined && {
          label: t("network"),
          value:
            target.container.network === undefined ? (
              <span data-testid="worker-target-network">
                {t("networkNone")}
              </span>
            ) : (
              <code data-testid="worker-target-network">
                {displayText(target.container.network)}
              </code>
            ),
          hint:
            target.container.network === undefined
              ? t("networkNoneHint")
              : t("networkNamedHint"),
        },
        pool !== undefined && {
          label: t("containers"),
          value: (
            <span data-testid="worker-target-reuse">
              {Object.hasOwn(REUSE_KEYS, pool.reuse)
                ? t(REUSE_KEYS[pool.reuse].label)
                : displayText(pool.reuse)}
            </span>
          ),
          hint: Object.hasOwn(REUSE_KEYS, pool.reuse)
            ? t(REUSE_KEYS[pool.reuse].hint)
            : undefined,
        },
        pool?.spares !== undefined && {
          label: t("sparesKept"),
          value: <span data-testid="worker-target-spares">{pool.spares}</span>,
        },
        pool !== undefined && {
          label: t("now"),
          value: <PoolCounts pool={pool} />,
        },
      ]}
    />
  );
}

/** A health state as a badge, its meaning on hover. */
function HealthBadge({ health }: { health: RemoteHealth }) {
  return (
    <Badge
      tone={healthTone(health.state)}
      title={healthHint(health.state)}
      testId="worker-target-health"
    >
      {healthLabel(health.state)}
    </Badge>
  );
}

/** The last canary: when, whether it passed, how long it took, and why it failed. */
function CanaryText({
  canary,
}: {
  canary: NonNullable<RemoteHealth["canary"]>;
}) {
  const t = useText(WORKER_TARGET_TEXT);
  return (
    <span data-testid="worker-target-canary">
      {t(canary.ok ? "canaryPassed" : "canaryFailed", { ms: canary.latencyMs })}{" "}
      <RelativeTime value={canary.at} />
      {canary.detail !== undefined && (
        <>
          : <span className="muted">{displayText(canary.detail)}</span>
        </>
      )}
    </span>
  );
}

/** The sessions a worker holds to its executor: open, resumed, lost. */
function sessionsText(
  sessions: NonNullable<NonNullable<WorkerTargetInfoDto["remote"]>["sessions"]>,
  t: Text<(typeof WORKER_TARGET_TEXT)["messages"]>,
): string {
  return t("sessionsCounts", {
    open: sessions.open,
    resumed: sessions.resumed,
    lost: sessions.lost,
  });
}

/**
 * What one worker says of its remote executor: where it is, the binding,
 * the health state and its reason, the last canary and the sessions. Rows
 * the worker did not report are left out.
 */
function RemoteFacts({ worker }: { worker: WorkerDto }) {
  const t = useText(WORKER_TARGET_TEXT);
  const target = worker.target;
  if (target?.kind !== "endpoint") {
    return null;
  }
  return (
    <RemoteExecutorFacts
      endpoint={target.endpoint}
      remote={target.remote}
      pending={t("remotePending")}
    />
  );
}

/** Props of {@link RemoteExecutorFacts}. */
export interface RemoteExecutorFactsProps {
  /** Where the executor is, when the API sent it (`serialize.exposeEndpoints`). */
  endpoint?: string;
  /** What the executor said about itself, absent until it has answered once. */
  remote?: WorkerTargetInfoDto["remote"];
  /** What to say while the executor has not answered yet. */
  pending: string;
  /**
   * The label of a row naming what the executor runs, with rows for its
   * declared name and its last answer: a runner's card, where no other card
   * says them. Absent, those rows are left out.
   */
  names?: string;
}

/**
 * A remote executor as label/value rows: where it is, the binding, the
 * health state and its reason, the last canary, the capacity and the
 * sessions. Shared by a remote worker's Target card and a remote runner's.
 */
export function RemoteExecutorFacts({
  endpoint,
  remote,
  pending,
  names,
}: RemoteExecutorFactsProps) {
  const t = useText(WORKER_TARGET_TEXT);
  if (remote === undefined) {
    return (
      <p
        className="muted"
        data-testid="worker-target-remote-pending"
      >
        {pending}
      </p>
    );
  }
  const health = remote.health;
  return (
    <KeyValue
      items={[
        endpoint !== undefined && {
          label: t("endpoint"),
          value: (
            <code data-testid="worker-target-endpoint">
              {displayText(endpoint)}
            </code>
          ),
        },
        names !== undefined &&
          remote.name !== undefined && {
            label: t("executorName"),
            value: (
              <code data-testid="worker-target-executor">
                {displayText(remote.name)}
              </code>
            ),
          },
        {
          label: t("binding"),
          value: (
            <code data-testid="worker-target-binding">
              {displayText(remote.binding)}
            </code>
          ),
        },
        names !== undefined &&
          remote.names !== undefined && {
            label: names,
            value: (
              <span data-testid="worker-target-names">
                {remote.names.includes("*")
                  ? t("namesAny")
                  : remote.names.map(displayText).join(", ")}
              </span>
            ),
          },
        health !== undefined && {
          label: t("health"),
          value: <HealthBadge health={health} />,
          ...(health.reason === undefined
            ? {}
            : {
                hint: (
                  <span data-testid="worker-target-health-reason">
                    {healthReasonText(health.reason)}
                  </span>
                ),
              }),
        },
        health?.canary !== undefined && {
          label: t("lastCanary"),
          value: <CanaryText canary={health.canary} />,
        },
        health?.capacity !== undefined && {
          label: t("capacity"),
          value: (
            <span data-testid="worker-target-capacity">
              {t(
                health.capacity.accepting
                  ? "capacityCounts"
                  : "capacityCountsFull",
                {
                  inFlight: health.capacity.inFlight,
                  max: health.capacity.max,
                },
              )}
            </span>
          ),
        },
        remote.sessions !== undefined && {
          label: t("sessions"),
          value: (
            <span data-testid="worker-target-sessions">
              {sessionsText(remote.sessions, t)}
            </span>
          ),
        },
        names !== undefined && {
          label: t("lastAnswer"),
          value: <RelativeTime value={remote.lastSeenAt} />,
        },
      ]}
    />
  );
}

/** Each instance's view of its remote executor, one row an instance. */
function RemoteInstances({
  workerKey,
  instances,
}: {
  /** The key, for the table's accessible name. */
  workerKey: string;
  /** The key's instances that run on a remote executor, two or more. */
  instances: readonly WorkerDto[];
}) {
  const t = useText(WORKER_TARGET_TEXT);
  const showSessions = instances.some(
    (worker) => worker.target?.remote?.sessions !== undefined,
  );
  return (
    <Table label={t("remoteTable", { key: workerKey })}>
      <thead>
        <tr>
          <th scope="col">{t("instance")}</th>
          <th scope="col">{t("health")}</th>
          <th scope="col">{t("lastCanary")}</th>
          {showSessions && <th scope="col">{t("sessions")}</th>}
        </tr>
      </thead>
      <tbody>
        {instances.map((worker) => {
          const remote = worker.target?.remote;
          const health = remote?.health;
          return (
            <tr
              key={worker.id}
              data-testid="worker-target-remote-instance"
            >
              <th scope="row">
                <code>{worker.id}</code>
              </th>
              <td>
                {health === undefined ? (
                  <span
                    className="muted"
                    title={t("remoteInstancePending")}
                  >
                    —
                  </span>
                ) : (
                  <>
                    <HealthBadge health={health} />
                    {health.reason !== undefined && (
                      <div className="muted">
                        {healthReasonText(health.reason)}
                      </div>
                    )}
                  </>
                )}
              </td>
              <td>
                {health?.canary === undefined ? (
                  <span className="muted">{t("canaryNone")}</span>
                ) : (
                  <CanaryText canary={health.canary} />
                )}
              </td>
              {showSessions && (
                <td>
                  {remote?.sessions === undefined
                    ? ""
                    : sessionsText(remote.sessions, t)}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

/** The instances a mixed-targets row covers: a count, and the first few ids. */
function InstanceIds({
  ids,
  t,
}: {
  /** The instances' ids, in order. */
  ids: readonly string[];
  /** The card's text. */
  t: Text<(typeof WORKER_TARGET_TEXT)["messages"]>;
}) {
  const named = ids.slice(0, NAMED_INSTANCES);
  const rest = ids.length - named.length;
  return (
    <>
      {t("instanceCount", { count: ids.length })}{" "}
      {named.map((id, index) => (
        <span key={id}>
          {index > 0 && ", "}
          <code>{id}</code>
        </span>
      ))}
      {rest > 0 && ` ${t("more", { count: rest })}`}
    </>
  );
}

/** One row per target the instances report, when they do not all report one. */
function MixedTargets({
  workerKey,
  groups,
}: {
  /** The key, for the table's accessible name. */
  workerKey: string;
  /** The groups, two or more. */
  groups: readonly TargetGroup[];
}) {
  const t = useText(WORKER_TARGET_TEXT);
  const showName = groups.some((group) => group.target?.name !== undefined);
  const showFile = groups.some((group) => group.target?.file !== undefined);
  const showImage = groups.some(
    (group) => group.target?.container !== undefined,
  );
  return (
    <>
      <p
        className="notice"
        role="note"
        data-testid="worker-target-differs"
      >
        {t("differs")}
      </p>
      <Table label={t("table", { key: workerKey })}>
        <thead>
          <tr>
            <th scope="col">{t("runsIn")}</th>
            <th scope="col">{t("processor")}</th>
            {showName && <th scope="col">{t("name")}</th>}
            {showFile && <th scope="col">{t("file")}</th>}
            {showImage && <th scope="col">{t("image")}</th>}
            <th scope="col">{t("instances")}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(({ target, ids }) => (
            <tr
              key={ids[0]}
              data-testid="worker-target-group"
            >
              <th
                scope="row"
                title={
                  target === undefined ? undefined : targetKindHint(target.kind)
                }
              >
                {target === undefined ? (
                  <Unknown />
                ) : (
                  targetKindLabel(target.kind)
                )}
              </th>
              <td>
                {target === undefined ? (
                  <Unknown />
                ) : (
                  processorLabel(target.processor)
                )}
              </td>
              {showName && (
                <td>
                  {target?.name !== undefined && (
                    <code>{displayText(target.name)}</code>
                  )}
                </td>
              )}
              {showFile && (
                <td>
                  {target?.file !== undefined && (
                    <code className="worker-target-file">
                      {displayText(target.file)}
                    </code>
                  )}
                </td>
              )}
              {showImage && (
                <td>
                  {target?.container !== undefined && (
                    <code className="worker-target-image">
                      {displayText(target.container.image)}
                      {target.container.runtime !== undefined &&
                        ` (${displayText(target.container.runtime)})`}
                    </code>
                  )}
                </td>
              )}
              <td>
                <InstanceIds
                  ids={ids}
                  t={t}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}

/**
 * Where a worker key's attempts run: in process, on a worker thread, in a
 * child process or on a custom target, whether they run a function or a
 * processor file, a custom target's name, and the file's path when the API
 * sends it.
 *
 * **A fact about how the worker was built, not a setting**: the target is not
 * among the settings an override replaces, and changing it is a redeploy, so
 * the card offers nothing to change and says so.
 *
 * **A worker too old to report it shows "—"** and a line saying so, never
 * "In process": that is only the default, and reading absence as it would
 * mislabel every worker not yet upgraded.
 *
 * **Instances that disagree are all shown.** One key's instances normally run
 * one build and report one target; when they report different ones — a
 * redeploy mid-rollout — the card lists each target with the instances that
 * report it, rather than the first instance's alone, which would state one
 * build's answer for all of them.
 */
export function WorkerTargetCard({
  workerKey,
  instances,
}: WorkerTargetCardProps) {
  const t = useText(WORKER_TARGET_TEXT);
  const groups = groupTargets(instances);
  return (
    <Card title={t("cardTitle")}>
      <div data-testid="worker-target">
        {groups.length === 0 ? (
          <p className="muted">{t("unknownYet")}</p>
        ) : (
          <>
            <p className="muted worker-target-note">{t("fixedNote")}</p>
            {groups.length === 1 ? (
              <>
                <TargetFacts
                  target={groups[0].target}
                  instances={instances}
                />
                {groups[0].target?.kind === "endpoint" &&
                  (instances.length === 1 ? (
                    <RemoteFacts worker={instances[0]} />
                  ) : (
                    <RemoteInstances
                      workerKey={workerKey}
                      instances={instances}
                    />
                  ))}
              </>
            ) : (
              <MixedTargets
                workerKey={workerKey}
                groups={groups}
              />
            )}
          </>
        )}
      </div>
    </Card>
  );
}
