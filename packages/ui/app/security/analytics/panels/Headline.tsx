/**
 * Headline totals (ui.md §7, PR-U2): active bans and bans made in the range
 * (`bans:read`); refused requests, distinct refused addresses, request-rule
 * and Tor refusals, challenges passed and failed (`analytics:read`). Drawn
 * as the page's figure strip, above the panels, with no card of its own
 * (layout PR 5a): bans made is the active bans' note, and the challenges
 * share one figure, "passed / failed".
 */
import type { StatItem } from "../../../kit/components/StatStrip";
import { StatStrip } from "../../../kit/components/StatStrip";
import { formatCount } from "../../../kit/charts/chart";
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

/** Props of {@link Headline}. */
export interface HeadlineProps {
  /** Whether the operator reads bans on the scope. */
  canBans: boolean;
}

/** A figure with its test id, inside a strip's value or hint. */
function Figure({ value, testId }: { value: string; testId: string }) {
  return <span data-testid={testId}>{value}</span>;
}

/** See the module's description. */
export function Headline({ canBans }: HeadlineProps) {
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
      title="Headline"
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
            label: "Active bans",
            value: (
              <Figure
                value={formatCount(bans.data.active)}
                testId="headline-active-bans"
              />
            ),
            hint: (
              <>
                <Figure
                  value={formatCount(created ?? 0)}
                  testId="headline-bans-made"
                />{" "}
                made in the range
              </>
            ),
          });
        const refusedAddresses = `${formatCount(distinct.data!.count)}${distinct.data!.other ? "+" : ""}`;
        items.push(
          {
            label: "Refused requests",
            value: (
              <Figure
                value={formatCount(refused)}
                testId="headline-refused"
              />
            ),
          },
          {
            label: "Refused addresses",
            value: (
              <Figure
                value={refusedAddresses}
                testId="headline-refused-addresses"
              />
            ),
          },
          {
            label: "Request-rule refusals",
            value: (
              <Figure
                value={formatCount(sum(isPatternRule))}
                testId="headline-rule-refusals"
              />
            ),
          },
          {
            label: "Tor refusals",
            value: (
              <Figure
                value={formatCount(sum(isTorRule))}
                testId="headline-tor-refusals"
              />
            ),
          },
          {
            label: "Challenges passed / failed",
            value: (
              <>
                <Figure
                  value={formatCount(outcomes.get("passed") ?? 0)}
                  testId="headline-challenges-passed"
                />
                {" / "}
                <Figure
                  value={formatCount(outcomes.get("failed") ?? 0)}
                  testId="headline-challenges-failed"
                />
              </>
            ),
          },
        );
        return (
          <StatStrip
            label="Headline"
            items={items}
          />
        );
      }}
    </Panel>
  );
}
