import type { ReactNode } from "react";
import type { SummonGroupStatusDto } from "../../../api/types";
import type { GroupCircuit, GroupShare } from "./summonGroupText";
import { Badge } from "../../../../kit/components/Badge";
import { cx } from "../../../../kit/components/classNames";
import { useFormat, useText } from "../../../../kit/i18n";
import { KeyValue } from "../../../../kit/components/KeyValue";
import { RelativeTime } from "../../../components/RelativeTime";
import { Table } from "../../../../kit/components/Table";
import { displayText } from "../../../format";
import { useUiConfig } from "../../../context";
import { useNow } from "../../../hooks/useNow";
import { useFeature, useUntargetedCanFn } from "../../../meta/hooks";
import { Link } from "../../../router";
import { summonGroupPath, summonTabPath } from "../../summoning/paths";
import { budgetUsedText, utcResetLabel } from "./budgetText";
import { SUMMON_GROUP_TEXT } from "./shared/text";
import { SummonBudget } from "./SummonBudget";
import {
  circuitKindLabel,
  groupCircuits,
  groupIsShared,
  groupShares,
  groupSharesText,
} from "./summonGroupText";
import { nodeTag, relativeTimeTag } from "../../../components/tags";

/** A tag linking its words to `queue`'s Summon tab, with `title` on hover. */
function summonTabLinkTag(
  queue: string,
  title: string,
): (children: ReactNode) => ReactNode {
  return (children) => (
    <Link
      to={summonTabPath(queue)}
      title={title}
    >
      {children}
    </Link>
  );
}

/** A tag showing its words as a warning badge, with `title` on hover. */
function warningBadgeTag(title: string): (children: ReactNode) => ReactNode {
  return (children) => (
    <Badge
      tone="warning"
      title={title}
    >
      {children}
    </Badge>
  );
}

/** Props of {@link SummonGroupCard}. */
export interface SummonGroupCardProps {
  /** The group, as the queue's summon status has it (`status.group`). */
  group: SummonGroupStatusDto;
  /** The queue whose Summon tab this is: its share's row is marked. */
  queue: string;
  /**
   * The queue's summoner kind (`status.summoner.provider.kind`), naming the
   * group's one `circuit` when the answer has no `circuits`; `undefined` when
   * not known here, which reads "this summoner".
   */
  kind: string | undefined;
}

/**
 * The summon group a queue's controller is in, on its Summon tab: the
 * group's name (linked to its row on the Summoning screen, where that
 * screen lists groups), the group's budget, the shared circuit per provider
 * kind, and today's attempts charged to the group by each member queue.
 *
 * A shared unit (`unit: "shared"`) is marked "Shared unit", and its shares
 * are the attempts that served each queue: one attempt serves every queue of
 * the unit and is counted on each, so they do not add up to the group's
 * budget, and the card says so ({@link groupSharesText}).
 *
 * The group arrives redacted to the member queues the caller may read, so
 * the share table is what those queues charged today, never a count of the
 * group's members.
 */
export function SummonGroupCard({ group, queue, kind }: SummonGroupCardProps) {
  const shares = groupShares(group);
  const circuits = groupCircuits(group, kind);
  const sharesText = groupSharesText(group);
  const t = useText(SUMMON_GROUP_TEXT);
  return (
    <section
      className="summon-group"
      data-testid="summon-group"
      aria-label={t("cardLabel", { group: group.name })}
    >
      <h3 className="summon-heading">
        {t.rich("cardHeading", {
          name: nodeTag(<GroupName name={group.name} />),
        })}
        {groupIsShared(group) && (
          <>
            {" "}
            <Badge
              tone="neutral"
              title={t("sharedUnitTitle")}
              testId="summon-group-unit"
            >
              {t("sharedUnit")}
            </Badge>
          </>
        )}
      </h3>
      <KeyValue
        items={[
          {
            key: "group-budget",
            label: t("groupBudget"),
            value: (
              <SummonBudget
                budget={group.budget}
                testId="summon-group-budget"
              />
            ),
            hint: budgetUsedText(group.budget),
          },
          ...circuits.map((circuit) => ({
            key: `circuit-${circuit.kind ?? ""}`,
            label: t("sharedCircuit", { kind: circuitKindLabel(circuit.kind) }),
            value: <CircuitState circuit={circuit} />,
          })),
        ]}
      />
      <h4 className="summon-subheading">{sharesText.heading}</h4>
      {/* Only beside shares: "these do not add up" says nothing about none. */}
      {sharesText.note !== undefined && shares.length > 0 && (
        <p
          className="muted summon-group-note"
          data-testid="summon-group-shares-note"
        >
          {sharesText.note}
        </p>
      )}
      {shares.length === 0 ? (
        <p
          className="muted"
          data-testid="summon-group-shares-empty"
        >
          {sharesText.empty}
        </p>
      ) : (
        <SharesTable
          label={sharesText.tableLabel}
          queue={queue}
          shares={shares}
        />
      )}
    </section>
  );
}

/**
 * The group's name, linked to its row on the Summoning screen where that
 * screen is routed (`sections.summoning`, `features.summonList`,
 * `queues.list`) and lists groups
 * (`features.summonStoredStatus`); plain text elsewhere, since the link
 * would land on a page without it.
 */
function GroupName({
  name,
}: {
  /** The group's name. */
  name: string;
}) {
  const shown = useUiConfig().sections.summoning ?? true;
  const listed = useFeature("summonList") === true;
  const stored = useFeature("summonStoredStatus") === true;
  // The untargeted map: what the nav, and so the routes, were built from.
  const canList = useUntargetedCanFn()("queues.list");
  const t = useText(SUMMON_GROUP_TEXT);
  if (!(shown && listed && stored && canList)) {
    return <span data-testid="summon-group-name">{name}</span>;
  }
  return (
    <Link
      to={summonGroupPath(name)}
      title={t("groupLinkTitle", { group: name })}
      data-testid="summon-group-name"
    >
      {name}
    </Link>
  );
}

/** Props of {@link SharesTable}. */
interface SharesTableProps {
  /** The table's accessible name ({@link groupSharesText}). */
  label: string;
  /** The queue whose Summon tab this is: its row is marked. */
  queue: string;
  /** The shares, in order. */
  shares: GroupShare[];
}

/**
 * Today's attempts charged to the group (for a shared unit, serving each
 * queue), per member queue the caller may read.
 */
function SharesTable({ label, queue, shares }: SharesTableProps) {
  const t = useText(SUMMON_GROUP_TEXT);
  const f = useFormat();
  return (
    <Table label={label}>
      <thead>
        <tr>
          <th scope="col">{t("queueHeader")}</th>
          <th
            scope="col"
            className="num"
          >
            {t("attemptsTodayHeader")}
          </th>
          <th scope="col">{t("lastHeader")}</th>
        </tr>
      </thead>
      <tbody>
        {shares.map((share) => {
          const current = share.queue === queue;
          return (
            <tr
              key={share.queue}
              data-testid={`summon-group-share-${share.queue}`}
              aria-current={current ? "true" : undefined}
              className={cx(current && "is-current")}
            >
              <th scope="row">
                <Link
                  to={summonTabPath(share.queue)}
                  title={t("summonTabTitle", { queue: share.queue })}
                >
                  {share.queue}
                </Link>
                {current && <span className="muted"> {t("thisQueue")}</span>}
              </th>
              <td className="num">
                {f.number(share.day, { maximumFractionDigits: 0 })}
              </td>
              <td>
                <RelativeTime value={share.lastAt} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

/** Props of {@link CircuitState}. */
export interface CircuitStateProps {
  /** The shared circuit of one provider kind. */
  circuit: GroupCircuit;
  /**
   * One short line, `"ecs: open until …"` or `"ecs: closed"`, as the
   * Summoning screen's groups list has it; the failures and the detail move
   * to the tooltip. Defaults to `false`: the card's fuller wording.
   */
  compact?: boolean;
  /** `data-testid` of the whole; defaults to `summon-group-circuit-<kind>` (`this-summoner` when the kind is unknown). */
  testId?: string;
}

/**
 * A group's shared circuit for one provider kind: "Closed" with its failure
 * count, or "Open" in the warning tone until it closes — absolute in UTC,
 * with the relative time beside it, as a budget's reset — with who opened it
 * (linked to that queue's Summon tab) and the failure's detail, where the
 * group's state names one the caller may read.
 */
export function CircuitState({
  circuit,
  compact = false,
  testId,
}: CircuitStateProps) {
  const now = useNow();
  const t = useText(SUMMON_GROUP_TEXT);
  const label = circuitKindLabel(circuit.kind);
  const id =
    testId ??
    `summon-group-circuit-${circuit.kind === undefined || circuit.kind === "" ? "this-summoner" : circuit.kind}`;
  const failures = t("failures", { count: circuit.failures });
  const opened = circuit.openedBy;
  const detail =
    opened?.detail === undefined ? undefined : displayText(opened.detail);
  const openUntil = circuit.openUntil;
  if (openUntil === undefined) {
    return compact ? (
      <span
        data-testid={id}
        data-open="false"
        title={failures}
      >
        {t("closedCompact", { kind: label })}
      </span>
    ) : (
      <span
        data-testid={id}
        data-open="false"
      >
        <Badge tone="success">{t("closed")}</Badge>{" "}
        <span className="muted">{failures}</span>
      </span>
    );
  }
  const openArgs = {
    time: utcResetLabel(openUntil, now),
    relative: relativeTimeTag(openUntil),
    opened: opened === undefined ? "no" : "yes",
    queue: opened?.queue ?? "",
    link:
      opened === undefined
        ? nodeTag(null)
        : summonTabLinkTag(
            opened.queue,
            t("summonTabTitle", { queue: opened.queue }),
          ),
  };
  if (compact) {
    return (
      <span
        className="summon-group-circuit is-open"
        data-testid={id}
        data-open="true"
        title={
          detail === undefined
            ? failures
            : t("failuresDetail", { failures, detail })
        }
      >
        {t.rich("openCompact", { ...openArgs, kind: label })}
      </span>
    );
  }
  return (
    <span
      className="summon-group-circuit is-open"
      data-testid={id}
      data-open="true"
    >
      {t.rich("open", {
        ...openArgs,
        badge: warningBadgeTag(t("openHint")),
      })}
      {detail !== undefined && <span className="muted"> — {detail}</span>}
    </span>
  );
}
