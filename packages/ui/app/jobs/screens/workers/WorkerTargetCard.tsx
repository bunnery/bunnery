import type { WorkerDto, WorkerTargetInfoDto } from "../../api/types";
import type { TargetGroup } from "./target";
import { Card } from "../../../kit/components/Card";
import { KeyValue } from "../../../kit/components/KeyValue";
import { Table } from "../../../kit/components/Table";
import type { Text } from "../../../kit/i18n";
import { useText } from "../../../kit/i18n";
import { displayText } from "../../format";
import {
  groupTargets,
  processorLabel,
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

/** One target as label/value rows: where it runs, what it runs, and what the API sent besides. */
function TargetFacts({
  target,
}: {
  /** The target every instance reports, or `undefined` when none reports one. */
  target: WorkerTargetInfoDto | undefined;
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
      ]}
    />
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
              <TargetFacts target={groups[0].target} />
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
