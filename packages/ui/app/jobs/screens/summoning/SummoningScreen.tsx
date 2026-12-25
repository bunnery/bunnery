import type { SummonListItemDto } from "../../api/types";
import { useQuery } from "@tanstack/react-query";
import { listSummonControllers, summonKeys } from "../../api/summon";
import { Badge } from "../../../kit/components/Badge";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ErrorView } from "../../components/ErrorView";
import { RelativeTime } from "../../components/RelativeTime";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { displayText } from "../../format";
import { useNow } from "../../hooks/useNow";
import { useCan, useMeta } from "../../meta/hooks";
import { POLL_INTERVAL_MS } from "../../queryClient";
import { Link } from "../../router";
import { providerReadiness } from "../providers/providerText";
import { utcResetLabel } from "../queues/panels/budgetText";
import { SummonBudget } from "../queues/panels/SummonBudget";
import { summonInert, summonOutcome } from "../queues/panels/summonText";
import { summonTabPath } from "./paths";
import { SummonGroupsSection } from "./SummonGroupsSection";
import { SUMMONING_TEXT } from "./text";

/**
 * How often the list is re-read: attempts and budgets move with the clock
 * and with summon checks, which no event this screen follows announces — so,
 * like the Summon panel, it polls at the base interval, live or not.
 */
const SUMMONING_REFRESH_MS = POLL_INTERVAL_MS;

/**
 * `/summon`: every summon controller in the API's process (`GET /summon`),
 * and, where the API reads summon state from storage
 * (`features.summonStoredStatus`), every queue whose controller runs
 * elsewhere (`local: false`: "Elsewhere", no actions), one row each — its queue (linked to the queue's Summon tab), the
 * summoner's kind and readiness, the last outcome and when, and the budget
 * left in each UTC window with when it resets, and an open circuit.
 *
 * Under the controllers, where the API reads summon state from storage, the
 * summon groups of the namespace ({@link SummonGroupsSection}).
 *
 * Routed only where the API serves the list (`features.summonList`) and the
 * caller may list queues (`queues.list`, the route's action); the nav entry
 * follows the same rule. The API then lists a controller only where the
 * caller may read its queue (`queues.read` on that queue).
 */
export function SummoningScreen() {
  const t = useText(SUMMONING_TEXT);
  const api = useApiClient();
  // `queues.list` is also what routes the queue screen, so every row links.
  const canList = useCan("queues.list");
  // Whether the API reads summon state from storage, and so also lists the
  // queues whose controller runs in another process.
  const stored = useMeta().features.summonStoredStatus === true;
  const list = useQuery({
    queryKey: summonKeys.list(api),
    queryFn: ({ signal }) => listSummonControllers(api, signal),
    refetchInterval: SUMMONING_REFRESH_MS,
    enabled: canList,
  });
  return (
    <div
      className="screen"
      data-testid="summoning-screen"
    >
      <PageHeader title={t("title")} />
      {!canList ? (
        <EmptyState
          title={t("deniedTitle")}
          description={t("deniedDescription")}
        />
      ) : list.isPending ? (
        <Spinner
          label={t("loading")}
          showLabel
        />
      ) : list.isError ? (
        <ErrorView
          error={list.error}
          title={t("loadError")}
          onRetry={() => void list.refetch()}
        />
      ) : list.data.controllers.length === 0 ? (
        <EmptyState
          title={t("emptyTitle")}
          description={t(stored ? "emptyStored" : "emptyLocal")}
        />
      ) : (
        <Table label={t("table")}>
          <thead>
            <tr>
              <th scope="col">{t("queue")}</th>
              <th scope="col">{t("summoner")}</th>
              <th scope="col">{t("readiness")}</th>
              <th
                scope="col"
                data-priority="2"
              >
                {t("lastOutcome")}
              </th>
              <th
                scope="col"
                data-priority="3"
              >
                {t("budgetLeft")}
              </th>
            </tr>
          </thead>
          <tbody>
            {list.data.controllers.map((item) => (
              <ControllerRow
                key={`${item.namespace}/${item.queue}`}
                item={item}
              />
            ))}
          </tbody>
        </Table>
      )}
      {canList && stored && (
        <SummonGroupsSection refetchInterval={SUMMONING_REFRESH_MS} />
      )}
    </div>
  );
}

/** Props of {@link ControllerRow}. */
interface ControllerRowProps {
  /** The controller, as `GET /summon` lists it. */
  item: SummonListItemDto;
}

/** Props of {@link SharedUnitLine}. */
interface SharedUnitLineProps {
  /** The row's queue (`item.queue`), naming the line's test id. */
  queue: string;
  /** The summon group the unit is the unit of (`item.group`). */
  group: string;
  /** The unit's queues the caller may read (`item.queues`), the row's own first. */
  queues: readonly string[];
}

/**
 * Under a shared unit's queue: the group it is the unit of, and each of its
 * queues the caller may read, linked to its Summon tab. The row's own queue
 * is listed too, so the line reads as the whole visible unit; queues hidden
 * from the caller are not counted.
 */
function SharedUnitLine({ queue, group, queues }: SharedUnitLineProps) {
  const t = useText(SUMMONING_TEXT);
  return (
    <span
      className="muted summoning-unit"
      data-testid={`summoning-unit-${queue}`}
    >
      {t("sharedUnit", { group: displayText(group) })}{" "}
      {queues.map((member, index) => (
        <span key={member}>
          {index > 0 && ", "}
          <Link
            to={summonTabPath(member)}
            title={t("summonTab", { queue: member })}
          >
            {displayText(member)}
          </Link>
        </span>
      ))}
    </span>
  );
}

/** One controller. */
function ControllerRow({ item }: ControllerRowProps) {
  const t = useText(SUMMONING_TEXT);
  const now = useNow();
  // Absent for a queue read from storage (`local: false`): its controller,
  // and so its summoner, runs in another process.
  const readiness =
    item.readiness === undefined
      ? undefined
      : providerReadiness(item.readiness);
  const last =
    item.last === undefined ? undefined : summonOutcome(item.last.outcome);
  return (
    <tr data-testid={`summoning-row-${item.queue}`}>
      <th scope="row">
        <Link
          to={summonTabPath(item.queue)}
          title={t("summonTab", { queue: item.queue })}
        >
          {item.queue}
        </Link>
        {item.group !== undefined && (
          <SharedUnitLine
            queue={item.queue}
            group={item.group}
            queues={item.queues ?? [item.queue]}
          />
        )}
      </th>
      <td>
        {item.kind === "" ? (
          // Read from storage before any claim recorded the summoner's kind.
          <span
            className="muted"
            title={t("kindUnknown")}
            data-testid="summoning-kind-unknown"
          >
            —
          </span>
        ) : (
          <code>{displayText(item.kind)}</code>
        )}
      </td>
      <td>
        {readiness === undefined ? (
          <span
            className="muted"
            title={t("elsewhereHint")}
          >
            {t("elsewhere")}
          </span>
        ) : (
          <Badge
            tone={readiness.tone}
            title={readiness.hint}
            testId="summoning-readiness"
          >
            {readiness.label}
          </Badge>
        )}
        {item.inert && (
          <>
            {" "}
            <Badge
              tone="neutral"
              title={summonInert(item.inertReason)}
              testId="summoning-inert"
            >
              {t("inert")}
            </Badge>
          </>
        )}
        {item.circuitOpenUntil !== undefined && (
          <>
            {" "}
            <Badge
              tone="warning"
              title={t("circuitHint", {
                until: utcResetLabel(item.circuitOpenUntil, now),
              })}
              testId="summoning-circuit"
            >
              {t("circuitOpen")}
            </Badge>
          </>
        )}
      </td>
      <td data-testid="summoning-last">
        {item.last === undefined || last === undefined ? (
          <span className="muted">{t("noneYet")}</span>
        ) : (
          <>
            <Badge
              tone={last.tone}
              title={last.hint}
            >
              {last.label}
            </Badge>{" "}
            <RelativeTime value={item.last.at} />
            {item.last.detail !== undefined && (
              <span className="muted"> — {displayText(item.last.detail)}</span>
            )}
          </>
        )}
      </td>
      <td>
        {item.budget === undefined ? (
          // None for summon state a newer @bunnery/jobs wrote: it is not read here.
          <span
            className="muted"
            data-testid={`summoning-budget-${item.queue}`}
          >
            —
          </span>
        ) : (
          <SummonBudget
            budget={item.budget}
            testId={`summoning-budget-${item.queue}`}
          />
        )}
      </td>
    </tr>
  );
}
