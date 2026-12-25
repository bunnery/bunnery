/**
 * Headline totals (ui.md §7, PR-U2): active bans and bans made in the range
 * (`bans:read`); refused requests, distinct refused addresses, request-rule
 * and Tor refusals, challenges passed and failed (`analytics:read`). Drawn
 * as the page's figure strip, above the panels, with no card of its own
 * (layout PR 5a): bans made is the active bans' note, and the challenges
 * share one figure, "passed / failed".
 */
import type { ReactNode } from "react";
import type { StatItem } from "../../../kit/components/StatStrip";
import { StatStrip } from "../../../kit/components/StatStrip";
import { formatCount } from "../../../kit/charts/chart";
import { useFormat, useText } from "../../../kit/i18n";
import {
  readBanTimeline,
  readDistinct,
  readSeries,
  readTop,
  sumBy,
} from "../api";
import { isPatternRule, isTorRule, REFUSING } from "../actions";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { HEADLINE_TEXT } from "./headlineText";

/** Props of {@link Headline}. */
export interface HeadlineProps {
  /** Whether the operator reads bans on the scope. */
  canBans: boolean;
}

/** A figure with its test id, inside a strip's value or hint. */
function Figure({ value, testId }: { value: string; testId: string }) {
  return <span data-testid={testId}>{value}</span>;
}

/** The bans made's figure, in its note. */
function madeTag(children: ReactNode): ReactNode {
  return <span data-testid="headline-bans-made">{children}</span>;
}

/** The challenges passed's figure. */
function passedTag(children: ReactNode): ReactNode {
  return <span data-testid="headline-challenges-passed">{children}</span>;
}

/** The challenges failed's figure. */
function failedTag(children: ReactNode): ReactNode {
  return <span data-testid="headline-challenges-failed">{children}</span>;
}

/** See the module's description. */
export function Headline({ canBans }: HeadlineProps) {
  const t = useText(HEADLINE_TEXT);
  const f = useFormat();
  const requests = usePanelQuery("headline.requests", (c) =>
    readSeries(c, "requests"),
  );
  const distinct = usePanelQuery("headline.distinct", (c) =>
    readDistinct(c, "refused.hourly", { kind: "ip" }, "hour"),
  );
  const rules = usePanelQuery("headline.rules", (c) =>
    readTop(c, "rules", { dryRun: "false" }, 100),
  );
  const challenges = usePanelQuery("headline.challenges", (c) =>
    readSeries(c, "challenges"),
  );
  const bans = usePanelQuery("headline.bans", readBanTimeline, {
    enabled: canBans,
  });
  // The ban figure is an extra: a deployment without the ban log keeps the rest.
  const states = [requests, distinct, rules, challenges];
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-headline"
      states={states}
      framed={false}
    >
      {() => {
        const byAction = sumBy(requests.data!, "action");
        const refused = [...byAction].reduce(
          (sum, [action, value]) => sum + (REFUSING.has(action) ? value : 0),
          0,
        );
        const refusing = rules.data!.rows.filter((row) =>
          REFUSING.has(row.dims.action ?? ""),
        );
        const sum = (keep: (rule: string) => boolean) =>
          refusing.reduce(
            (total, row) => total + (keep(row.dims.rule ?? "") ? row.value : 0),
            0,
          );
        const outcomes = sumBy(challenges.data!, "outcome");
        const created = bans.data?.points.reduce(
          (total, point) =>
            total + Object.values(point.created).reduce((a, b) => a + b, 0),
          0,
        );
        const items: StatItem[] = [];
        if (canBans && bans.data !== undefined)
          items.push({
            label: t("activeBans"),
            value: (
              <Figure
                value={formatCount(bans.data.active, f.locale)}
                testId="headline-active-bans"
              />
            ),
            hint: t.rich("bansMade", {
              count: Math.round(created ?? 0),
              made: madeTag,
            }),
          });
        const refusedAddresses = t(
          distinct.data!.other ? "addressesAtLeast" : "addresses",
          { count: Math.round(distinct.data!.count) },
        );
        items.push(
          {
            label: t("refusedRequests"),
            value: (
              <Figure
                value={formatCount(refused, f.locale)}
                testId="headline-refused"
              />
            ),
          },
          {
            label: t("refusedAddresses"),
            value: (
              <Figure
                value={refusedAddresses}
                testId="headline-refused-addresses"
              />
            ),
          },
          {
            label: t("ruleRefusals"),
            value: (
              <Figure
                value={formatCount(sum(isPatternRule), f.locale)}
                testId="headline-rule-refusals"
              />
            ),
          },
          {
            label: t("torRefusals"),
            value: (
              <Figure
                value={formatCount(sum(isTorRule), f.locale)}
                testId="headline-tor-refusals"
              />
            ),
          },
          {
            label: t("challenges"),
            value: t.rich("challengesValue", {
              passed: Math.round(outcomes.get("passed") ?? 0),
              failed: Math.round(outcomes.get("failed") ?? 0),
              passedFigure: passedTag,
              failedFigure: failedTag,
            }),
          },
        );
        return (
          <StatStrip
            label={t("title")}
            items={items}
          />
        );
      }}
    </Panel>
  );
}
