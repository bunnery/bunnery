import type {
  SummonCapabilitiesDto,
  SummonPolicyDto,
  SummonStatusDto,
} from "../../../api/types";
import type { SummonPolicyPart, SummonPolicyRow } from "./summonPolicyText";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { demandKeys } from "../../../api/demand";
import { isApiError } from "../../../api/errors";
import { listProviders, providerKeys } from "../../../api/providers";
import { queryKeys } from "../../../api/queryKeys";
import { queueKeys } from "../../../api/queues";
import {
  getSummonStatus,
  resetSummon,
  summonKeys,
  summonNow,
} from "../../../api/summon";
import { Badge } from "../../../../kit/components/Badge";
import { Button } from "../../../../kit/components/Button";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { EmptyState } from "../../../../kit/components/EmptyState";
import { Checkbox } from "../../../../kit/components/inputs";
import { KeyValue } from "../../../../kit/components/KeyValue";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { RelativeTime } from "../../../components/RelativeTime";
import { Spinner } from "../../../../kit/components/Spinner";
import { Table } from "../../../../kit/components/Table";
import { useToast } from "../../../../kit/components/toast";
import { useFormat, useText } from "../../../../kit/i18n";
import { useApiClient } from "../../../context";
import { displayText } from "../../../format";
import { useApiMutation } from "../../../hooks/useApiMutation";
import { canPerform, useCan, useFeature, useMeta } from "../../../meta/hooks";
import { Link } from "../../../router";
import { providerReadiness } from "../../providers/providerText";
import { TestConnection } from "../../providers/TestConnection";
import { summonTabPath } from "../../summoning/paths";
import { formatMs } from "../duration";
import { useCanMutate } from "../gating";
import { useRefreshInterval } from "../live";
import { budgetUsedText } from "./budgetText";
import { SUMMON_TEXT } from "./shared/text";
import { SummonBudget } from "./SummonBudget";
import { SummonGroupCard } from "./SummonGroupCard";
import {
  summonBudgetDefaulted,
  summonPolicyPerQueue,
  summonPolicyRows,
  summonPolicyVisibility,
} from "./summonPolicyText";
import {
  attemptCoverage,
  COVERAGE_NONE,
  showCoverage,
  summonActionsOffered,
  summonCheckSummary,
  summonInert,
  summonLastDetail,
  summonLastMissing,
  summonOutcome,
  summonPartialText,
  summonStateKnown,
  summonStyle,
} from "./summonText";
import { SUMMON_PANEL_TEXT, SUMMON_POLICY_TEXT } from "./text";
import { ISOLATION_TEXT, isolationDeclaredText } from "../../isolation";

/** Props of {@link SummonPanel}. */
export interface SummonPanelProps {
  /** The queue. */
  queue: string;
}

/**
 * A queue's summoning (`GET /queues/:queue/summon`): who summons its workers,
 * what is on its way, what holds the next attempt back, the summon group it
 * is in (when it is in one), and the two opt-in actions — "summon now" and
 * reset (`queues.summon`).
 *
 * Shown only where the status answers a status: the queue screen reads it
 * before offering the tab, and a queue with no summoning (`configured:
 * false`, or 409 `SUMMON_NOT_CONFIGURED` from @bunnery/jobs 3.2 and earlier) has
 * no tab at all.
 *
 * A shared summon unit (a status with `queues`) is one process serving
 * several queues: the panel names them, warns when another group's units
 * were seen on them, and offers the actions only where the caller may
 * summon every one of them ({@link useUnitCanSummon}).
 *
 * Where the API sends it (`features.summonPolicy`), the controller's policy
 * follows the summoner ({@link SummonPolicy}); a status read from another
 * process's controller has none, and says so in a line.
 *
 * `local` is always `true` today. A `false` answer — a controller in another
 * process, read from the store — is shown read-only: no actions, since both
 * need a controller in the API's own process.
 */
export function SummonPanel({ queue }: SummonPanelProps) {
  const api = useApiClient();
  const canMutate = useCanMutate();
  const refetchInterval = useRefreshInterval("summon");
  const t = useText(SUMMON_PANEL_TEXT);
  const summonText = useText(SUMMON_TEXT);
  const policyText = useText(SUMMON_POLICY_TEXT);
  const [confirming, setConfirming] = useState<"summon" | "reset" | null>(null);
  const [force, setForce] = useState(true);
  // Off each time the dialog opens: clearing the budget is never carried over.
  const [clearBudget, setClearBudget] = useState(false);
  // The API takes `{ budget: true }` (and serves `GET /summon`) only where it says so.
  const canClearBudget = useFeature("summonResetBudget") === true;
  // The status carries the controller's policy only where the API says so.
  const policyFeature = useFeature("summonPolicy") === true;
  const status = useQuery({
    queryKey: summonKeys.status(api, queue),
    queryFn: ({ signal }) => getSummonStatus(api, queue, signal),
    refetchInterval,
    placeholderData: keepPreviousData,
  });
  const toast = useToast();
  const unitCanSummon = useUnitCanSummon(status.data?.queues);
  // A shared unit's actions need queues.summon on every queue it serves,
  // hidden ones included, and the 403 names none of them: say so.
  const onActionError = (error: Error) => {
    if (
      status.data?.queues !== undefined &&
      isApiError(error) &&
      error.status === 403
    ) {
      toast.error(summonText("sharedUnitForbidden"), {
        description: error.detail ?? error.title,
      });
    }
  };
  const invalidate = [
    ...summonKeys.changed(api, queue),
    demandKeys.queue(queue),
    queueKeys.workers(queue),
  ];
  const summon = useApiMutation({
    mutationFn: (skipCooldown: boolean) => summonNow(api, queue, skipCooldown),
    successMessage: (result) => summonCheckSummary(result),
    invalidate,
    toastErrors: false,
    onError: onActionError,
  });
  const reset = useApiMutation({
    mutationFn: (budget: boolean) =>
      resetSummon(api, queue, budget ? { budget: true } : {}),
    successMessage: (_result, budget) =>
      budget ? t("resetDoneBudget", { queue }) : t("resetDone", { queue }),
    invalidate,
    toastErrors: false,
    onError: onActionError,
  });

  if (status.isPending) {
    return (
      <Spinner
        label={t("loading")}
        showLabel
      />
    );
  }
  if (status.isError) {
    return (
      <ProblemBanner
        error={status.error}
        title={t("loadFailed")}
        onRetry={() => void status.refetch()}
      />
    );
  }
  if (status.data === null) {
    return (
      <EmptyState
        title={t("emptyTitle")}
        description={t("emptyDescription")}
      />
    );
  }
  const data = status.data;
  const policyView = summonPolicyVisibility(policyFeature, data);
  const actionable = summonActionsOffered(
    data,
    // A single queue's own map decides, as it always has; a shared unit's,
    // every member's map.
    unitCanSummon ?? canMutate("queues.summon"),
  );
  return (
    <div
      className="summon-panel"
      data-testid="queue-summon"
    >
      {data.inert && (
        <p
          className="notice"
          role="note"
          data-testid="summon-inert"
        >
          {summonInert(data.inertReason)}
        </p>
      )}
      {!data.local && (
        <p
          className="notice"
          role="note"
          data-testid="summon-stored"
        >
          {t("stored")}
        </p>
      )}
      {data.overlaps !== undefined && data.overlaps.length > 0 && (
        <p
          className="notice"
          role="note"
          data-testid="summon-overlaps"
        >
          {t(data.queues === undefined ? "overlapsQueue" : "overlapsUnit", {
            groups: data.overlaps.map(displayText).join(", "),
          })}
        </p>
      )}
      <SummonState
        status={data}
        queue={queue}
        policy={policyView === "shown" ? data.policy : undefined}
      />
      {data.group !== undefined && (
        <SummonGroupCard
          group={data.group}
          queue={queue}
          kind={data.summoner?.provider.kind}
        />
      )}
      {data.summoner && <Summoner summoner={data.summoner} />}
      {policyView === "shown" && data.policy !== undefined && (
        <SummonPolicy
          policy={data.policy}
          capabilities={data.summoner?.capabilities}
          queue={queue}
        />
      )}
      {policyView === "elsewhere" && (
        <p
          className="muted"
          data-testid="summon-policy-elsewhere"
        >
          {policyText("elsewhere")}
        </p>
      )}
      {summonStateKnown(data) && data.pending.length > 0 && (
        <PendingTable
          queue={queue}
          queues={data.queues}
          pending={data.pending}
        />
      )}
      {actionable && (
        <div
          className="summon-actions"
          role="group"
          aria-label={t("actionsLabel")}
        >
          <Button
            variant="primary"
            onClick={() => setConfirming("summon")}
            disabled={summon.isPending}
          >
            {t("summonNow")}
          </Button>
          <Button
            onClick={() => {
              setClearBudget(false);
              setConfirming("reset");
            }}
            disabled={reset.isPending}
          >
            {t("reset")}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirming === "summon"}
        onClose={() => setConfirming(null)}
        title={t("summonTitle", { queue })}
        description={t("summonDescription")}
        confirmLabel={t("summonConfirm")}
        onConfirm={() => summon.mutateAsync(force)}
      >
        <Checkbox
          checked={force}
          onChange={setForce}
          label={t("skipCooldown")}
          hint={t("skipCooldownHint")}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={confirming === "reset"}
        onClose={() => setConfirming(null)}
        title={t("resetTitle", { queue })}
        description={t("resetDescription")}
        variant="danger"
        confirmLabel={t("resetConfirm")}
        onConfirm={() => reset.mutateAsync(canClearBudget && clearBudget)}
      >
        {canClearBudget && (
          <Checkbox
            checked={clearBudget}
            onChange={setClearBudget}
            label={t("clearBudget")}
            hint={t("clearBudgetHint")}
          />
        )}
      </ConfirmDialog>
    </div>
  );
}

/**
 * Whether the caller may summon or reset a shared unit (`queues`): only with
 * `queues.summon` on **every** queue the status lists, each judged by its own
 * targeted map (`GET /meta/permissions?queue=<member>`, the request the
 * queue screen's own scope makes, so its own queue's is shared with it), and
 * not read-only. `false` while any map is loading or after one failed: the
 * server refuses the action on any member, so a guess would offer a button
 * that fails. Members hidden from the caller cannot be asked about; the
 * server's 403 covers them.
 *
 * `undefined` for a single queue's status (`queues` absent), which reads no
 * other map: its own scope decides, as before.
 */
function useUnitCanSummon(
  queues: readonly string[] | undefined,
): boolean | undefined {
  const api = useApiClient();
  const { readOnly } = useMeta();
  const maps = useQueries({
    queries: (queues ?? []).map((member) => ({
      queryKey: queryKeys.permissions({ queue: member }),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.getPermissions({ queue: member }, signal),
    })),
  });
  if (queues === undefined) {
    return undefined;
  }
  return (
    !readOnly &&
    maps.length > 0 &&
    maps.every(
      (map) => map.data !== undefined && canPerform(map.data, "queues.summon"),
    )
  );
}

/** Props of {@link SummonState}. */
interface SummonStateProps {
  /** The status. */
  status: SummonStatusDto;
  /** The queue whose Summon tab this is: marked among a shared unit's queues. */
  queue: string;
  /**
   * The controller's policy where the panel shows it, so the Budget row can
   * say when the budget is the default; `undefined` otherwise.
   */
  policy: SummonPolicyDto | undefined;
}

/**
 * What holds the next attempt back, and the last thing that happened. For
 * summon state the server could not read ({@link summonStateKnown}), only
 * the last outcome: the rest would be placeholders. For a shared unit, first
 * the queues it serves, and a last attempt that registered on only some of
 * them says which it missed ({@link summonLastMissing}) in place of its raw
 * `partial:<queues>` detail.
 */
function SummonState({ status, queue, policy }: SummonStateProps) {
  const last =
    status.last === undefined ? undefined : summonOutcome(status.last.outcome);
  const missing =
    status.last === undefined ? [] : summonLastMissing(status.last);
  const detail =
    status.last === undefined ? undefined : summonLastDetail(status.last);
  const known = summonStateKnown(status);
  const t = useText(SUMMON_PANEL_TEXT);
  const summonText = useText(SUMMON_TEXT);
  const f = useFormat();
  return (
    <KeyValue
      items={[
        status.queues !== undefined && {
          key: "unit",
          label: t("unitLabel"),
          value: (
            <UnitQueues
              queue={queue}
              queues={status.queues}
            />
          ),
          hint: t("unitHint"),
        },
        {
          key: "last",
          label: t("lastLabel"),
          value:
            status.last === undefined || last === undefined ? (
              <span data-testid="summon-last">{t("noneYet")}</span>
            ) : (
              <span data-testid="summon-last">
                <Badge
                  tone={last.tone}
                  title={last.hint}
                >
                  {last.label}
                </Badge>{" "}
                <RelativeTime value={status.last.at} />
                {detail !== undefined && (
                  <span className="muted"> — {detail}</span>
                )}
                {missing.length > 0 && (
                  <span
                    className="summon-last-missing"
                    data-testid="summon-last-missing"
                  >
                    {summonPartialText(missing)}
                  </span>
                )}
              </span>
            ),
          hint:
            status.last !== undefined && missing.length > 0
              ? summonText("partialHint")
              : undefined,
        },
        known && {
          key: "pending",
          label: t("pendingLabel"),
          value: (
            <span data-testid="summon-pending-count">
              {f.number(status.pending.length)}
            </span>
          ),
          hint: t("pendingHint"),
        },
        known && {
          key: "failures",
          label: t("failuresLabel"),
          value: (
            <span data-testid="summon-failures">
              {f.number(status.failures, { maximumFractionDigits: 0 })}
            </span>
          ),
          hint: t("failuresHint"),
        },
        known &&
          status.backoffUntil !== undefined && {
            key: "backoff",
            label: t("backoffLabel"),
            value: (
              <span data-testid="summon-backoff">
                <RelativeTime value={status.backoffUntil} />
              </span>
            ),
          },
        known &&
          status.capacityUntil !== undefined && {
            key: "capacity",
            label: t("capacityLabel"),
            value: (
              <span data-testid="summon-capacity">
                <RelativeTime value={status.capacityUntil} />
              </span>
            ),
            hint: t("capacityHint"),
          },
        known &&
          status.circuitOpenUntil !== undefined && {
            key: "circuit",
            label: t("circuitLabel"),
            value: (
              <span data-testid="summon-circuit">
                <RelativeTime value={status.circuitOpenUntil} />
              </span>
            ),
            hint: t("circuitHint"),
          },
        known &&
          status.budget !== undefined && {
            key: "budget",
            label: t("budgetLabel"),
            value: (
              <>
                <SummonBudget
                  budget={status.budget}
                  testId="summon-budget"
                  // Its own budget off, the group's applies to it, unless the
                  // group's is off too: then no limit applies at all.
                  group={
                    status.group !== undefined &&
                    status.group.budget.off !== true
                  }
                />
                {summonBudgetDefaulted(policy) && (
                  <>
                    {" "}
                    <DefaultTag />
                  </>
                )}
              </>
            ),
            // The row shows what is left; the counts used stay in view here.
            hint: budgetUsedText(status.budget),
          },
      ]}
    />
  );
}

/** Props of {@link UnitQueues}. */
interface UnitQueuesProps {
  /** The queue whose Summon tab this is: marked in the list. */
  queue: string;
  /** The unit's queues the caller may read (`status.queues`). */
  queues: readonly string[];
}

/**
 * A shared unit's queues in a line, "One process for 3 queues: renders,
 * thumbs, previews", each linked to its Summon tab and this one marked.
 * The count is of the queues listed: ones hidden from the caller are not
 * in it, so it never claims the unit's total.
 */
function UnitQueues({ queue, queues }: UnitQueuesProps) {
  const t = useText(SUMMON_PANEL_TEXT);
  return (
    <span data-testid="summon-unit">
      {t.rich("unitQueues", {
        count: queues.length,
        queues: () =>
          queues.map((member, index) => {
            const current = member === queue;
            return (
              <span key={member}>
                {index > 0 && ", "}
                <Link
                  to={summonTabPath(member)}
                  title={t("summonTabTitle", { queue: member })}
                >
                  {displayText(member)}
                </Link>
                {current && <ThisQueue />}
              </span>
            );
          }),
      })}
    </span>
  );
}

/** The muted mark beside the queue whose Summon tab this is. */
function ThisQueue() {
  const t = useText(SUMMON_PANEL_TEXT);
  return <span className="muted"> {t("thisQueue")}</span>;
}

/** The summoner: who provides it, what it declares, and its facts. */
function Summoner({
  summoner,
}: {
  /** The status's summoner. */
  summoner: NonNullable<SummonStatusDto["summoner"]>;
}) {
  const { provider, capabilities, facts } = summoner;
  const factEntries = Object.entries(facts);
  const readiness = providerReadiness(summoner.readiness);
  const preflight = useProviderPreflight(summoner.providerId);
  const canMutate = useCanMutate();
  const name = displayText(provider.displayName ?? provider.kind);
  const t = useText(SUMMON_PANEL_TEXT);
  const isolation = useText(ISOLATION_TEXT);
  return (
    <div
      className="summon-summoner"
      data-testid="summon-summoner"
    >
      <h3 className="summon-heading">{t("summonerHeading")}</h3>
      <KeyValue
        items={[
          {
            key: "provider",
            label: t("providerLabel"),
            value: (
              <span data-testid="summon-provider">
                {displayText(provider.displayName ?? provider.kind)}{" "}
                <span className="muted">
                  {displayText(provider.name)} {displayText(provider.version)}
                </span>
              </span>
            ),
          },
          {
            key: "readiness",
            label: t("readinessLabel"),
            value: (
              <Badge
                tone={readiness.tone}
                title={readiness.hint}
                testId="summon-readiness"
              >
                {readiness.label}
              </Badge>
            ),
            hint: readiness.hint,
          },
          // Declared once the summoner is ready: unknown before.
          ...(capabilities === undefined
            ? []
            : [
                {
                  key: "style",
                  label: t("styleLabel"),
                  value: summonStyle(capabilities.style),
                },
                {
                  key: "boot",
                  // The provider's default: the policy's own is in the Policy block.
                  label: t("bootLabel"),
                  value: formatMs(capabilities.bootBudgetMs),
                  hint: t("bootHint"),
                },
                {
                  key: "lifetime",
                  label: t("lifetimeLabel"),
                  value:
                    capabilities.maxLifetimeMs === null
                      ? t("noPlatformLimit")
                      : formatMs(capabilities.maxLifetimeMs),
                },
                {
                  key: "isolation",
                  label: isolation("label"),
                  value: (
                    <span
                      data-testid="summon-isolation"
                      className={
                        capabilities.isolation === undefined
                          ? "muted"
                          : undefined
                      }
                    >
                      {isolationDeclaredText(capabilities.isolation)}
                    </span>
                  ),
                  hint: isolation("hint"),
                },
              ]),
          ...factEntries.map(([key, value]) => ({
            key: `fact-${key}`,
            label: displayText(key),
            value: <code>{displayText(value)}</code>,
          })),
        ]}
      />
      {summoner.providerId !== undefined &&
        preflight &&
        canMutate("providers.validate") && (
          <TestConnection
            providerId={summoner.providerId}
            label={name}
          />
        )}
    </div>
  );
}

/** Props of {@link SummonPolicy}. */
interface SummonPolicyProps {
  /** The status's policy. */
  policy: SummonPolicyDto;
  /** The summoner's capabilities, once it is ready: the platform's shutdown, lifetime cap and style. */
  capabilities: SummonCapabilitiesDto | undefined;
  /** The queue, for the per-queue table's name. */
  queue: string;
}

/**
 * The policy the queue's controller runs with (`status.policy`), every value
 * in words and marked "default" where the policy did not set it
 * ({@link summonPolicyRows}); a shared unit's per-queue capacities as a
 * table after Workers, each value the unit's overrides set marked
 * "override". The platform's shutdown is the summoner's, not the policy's.
 */
function SummonPolicy({ policy, capabilities, queue }: SummonPolicyProps) {
  const rows = summonPolicyRows(policy, capabilities);
  const perQueue = summonPolicyPerQueue(policy);
  const t = useText(SUMMON_PANEL_TEXT);
  const items = rows.flatMap((row) => [
    {
      key: row.id,
      label: row.label,
      value: <PolicyValue row={row} />,
      hint: row.hint,
    },
    ...(row.id === "workers" && perQueue !== undefined
      ? [
          {
            key: "per-queue",
            label: t("perQueueLabel"),
            value: (
              <PerQueueTable
                queue={queue}
                rows={perQueue}
              />
            ),
            hint: t("perQueueHint"),
          },
        ]
      : []),
  ]);
  return (
    <div
      className="summon-policy"
      data-testid="summon-policy"
    >
      <h3 className="summon-heading">{t("policyHeading")}</h3>
      <KeyValue items={items} />
    </div>
  );
}

/** A policy row's value: its pieces, each muted or tagged as the row says. */
function PolicyValue({
  row,
}: {
  /** The row. */
  row: SummonPolicyRow;
}) {
  return (
    <span data-testid={`summon-policy-${row.id}`}>
      {row.parts.map((part, index) => (
        <span
          // The pieces are fixed for a row: their position is their identity.
          // eslint-disable-next-line react/no-array-index-key
          key={index}
        >
          {part.joiner}
          <PolicyPart part={part} />
          {part.tag && (
            <>
              {" "}
              <DefaultTag />
            </>
          )}
        </span>
      ))}
      {row.tag && (
        <>
          {" "}
          <DefaultTag />
        </>
      )}
    </span>
  );
}

/** One piece of a policy value: its names as code chips, or its text. */
function PolicyPart({
  part,
}: {
  /** The piece. */
  part: SummonPolicyPart;
}) {
  if (part.names !== undefined && part.names.length > 0) {
    return (
      <span className="summon-policy-names">
        {part.names.map((name) => (
          <code key={name}>{name}</code>
        ))}
      </span>
    );
  }
  return <span className={part.muted ? "muted" : undefined}>{part.text}</span>;
}

/** The muted "default" tag of a value the policy did not set. */
function DefaultTag() {
  const t = useText(SUMMON_POLICY_TEXT);
  return (
    <span
      className="summon-policy-tag muted"
      title={t("defaultHint")}
      data-testid="summon-policy-default"
    >
      {t("defaultTag")}
    </span>
  );
}

/** A shared unit's per-queue capacities, each override marked. */
function PerQueueTable({
  queue,
  rows,
}: {
  /** The queue whose tab this is, for the table's name. */
  queue: string;
  /** The rows ({@link summonPolicyPerQueue}). */
  rows: NonNullable<ReturnType<typeof summonPolicyPerQueue>>;
}) {
  const t = useText(SUMMON_PANEL_TEXT);
  return (
    <div data-testid="summon-policy-per-queue">
      <Table label={t("perQueueTable", { queue })}>
        <thead>
          <tr>
            <th scope="col">{t("queueHeader")}</th>
            <th scope="col">{t("jobsPerWorkerHeader")}</th>
            <th
              scope="col"
              className="num"
            >
              {t("maxWorkersHeader")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.queue}
              data-testid={`summon-policy-per-queue-${row.queue}`}
            >
              <th scope="row">{row.queue}</th>
              <td>
                {row.jobsPerWorker}
                {row.jobsPerWorkerOverride && <OverrideTag />}
              </td>
              <td className="num">
                {row.maxWorkers}
                {row.maxWorkersOverride && <OverrideTag />}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/** The "override" tag of a per-queue value the unit's overrides set. */
function OverrideTag() {
  const t = useText(SUMMON_POLICY_TEXT);
  return (
    <>
      {" "}
      <Badge
        tone="accent"
        title={t("overrideHint")}
        testId="summon-policy-override"
      >
        {t("overrideTag")}
      </Badge>
    </>
  );
}

/**
 * Whether the summoner's provider has a preflight, so "Test connection"
 * checks the platform: `GET /providers` says so, read only where the API
 * serves it (`features.providers`) and the caller may read providers
 * (`providers.read`). Without either, the answer is no and nothing is read.
 */
function useProviderPreflight(providerId: string | undefined): boolean {
  const api = useApiClient();
  const meta = useMeta();
  const canRead = useCan("providers.read");
  const enabled =
    providerId !== undefined && meta.features.providers && canRead;
  const list = useQuery({
    queryKey: providerKeys.list,
    queryFn: ({ signal }) => listProviders(api, signal),
    enabled,
    staleTime: 30_000,
  });
  return (
    enabled &&
    list.data?.providers.some(
      (item) => item.id === providerId && item.preflight,
    ) === true
  );
}

/**
 * The attempts on their way. A shared unit's carry their coverage, how far
 * each has got on each of the unit's queues: a Coverage column, where at
 * least one attempt has it.
 */
function PendingTable({
  queue,
  queues,
  pending,
}: {
  /** The queue, for the table's name; marked in a Coverage cell. */
  queue: string;
  /** A shared unit's queues (`status.queues`), the order a Coverage cell lists them in; `undefined` for one queue. */
  queues: readonly string[] | undefined;
  /** The attempts, oldest first. */
  pending: SummonStatusDto["pending"];
}) {
  // Only when the API sent some (`serialize.exposeSummonHandles`): nothing
  // marks handles withheld.
  const showHandles = pending.some((attempt) => attempt.handles !== undefined);
  const coverage = showCoverage(pending);
  const t = useText(SUMMON_PANEL_TEXT);
  const summonText = useText(SUMMON_TEXT);
  const f = useFormat();
  return (
    <Table label={t("pendingTable", { queue })}>
      <thead>
        <tr>
          <th scope="col">{t("attemptHeader")}</th>
          <th scope="col">{t("startedHeader")}</th>
          <th scope="col">{t("lostHeader")}</th>
          <th
            scope="col"
            className="num"
          >
            {t("workersHeader")}
          </th>
          <th scope="col">{t("summonerHeader")}</th>
          {coverage && <th scope="col">{summonText("coverageHeader")}</th>}
          {showHandles && <th scope="col">{t("handlesHeader")}</th>}
        </tr>
      </thead>
      <tbody>
        {pending.map((attempt) => (
          <tr
            key={attempt.id}
            data-testid={`summon-pending-${attempt.id}`}
          >
            <th scope="row">
              <code>{displayText(attempt.id)}</code>
            </th>
            <td>
              <RelativeTime value={attempt.at} />
            </td>
            <td>
              <RelativeTime value={attempt.until} />
            </td>
            <td className="num">
              {f.number(attempt.count, { maximumFractionDigits: 0 })}
            </td>
            <td>{displayText(attempt.kind)}</td>
            {coverage && (
              <td>
                <CoverageCell
                  attempt={attempt.id}
                  badges={attemptCoverage(attempt.coverage, queues, queue)}
                />
              </td>
            )}
            {showHandles && (
              <td>
                {attempt.handles?.map((handle) => (
                  <code
                    key={handle}
                    className="worker-target-file"
                  >
                    {displayText(handle)}
                  </code>
                ))}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** Props of {@link CoverageCell}. */
interface CoverageCellProps {
  /** The attempt's id, naming each badge's `data-testid`. */
  attempt: string;
  /** Its coverage's badges ({@link attemptCoverage}); `undefined` for an attempt without. */
  badges: ReturnType<typeof attemptCoverage>;
}

/**
 * One attempt's coverage: a badge per queue — "✓ renders" registered,
 * "renders pending", "✗ renders missing" — this tab's queue marked; "—" for
 * an attempt without (one queue's, or a status whose reads of it failed).
 */
function CoverageCell({ attempt, badges }: CoverageCellProps) {
  if (badges === undefined || badges.length === 0) {
    return <span className="muted">{COVERAGE_NONE}</span>;
  }
  return (
    <ul className="summon-coverage">
      {badges.map((badge) => (
        <li key={badge.queue}>
          <Badge
            tone={badge.tone}
            title={badge.title}
            testId={`summon-coverage-${attempt}-${badge.queue}`}
          >
            {badge.label}
          </Badge>
          {badge.current && <ThisQueue />}
        </li>
      ))}
    </ul>
  );
}
