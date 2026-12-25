/**
 * Traffic over time (ui.md §7, PR-U2): requests by action, stacked in a
 * column per bucket with axes (layout PR 7), at the
 * range's tier, with the dry run's would-block as a dashed line; while the
 * range ends now, the live overview's per-second counts are added to the
 * newest bucket as they arrive. Every bucket of the range is drawn and
 * listed, one with no traffic at 0 (#933).
 */
import type { StackedBarsPoint } from "../../../kit/charts/StackedBars";
import { useMemo, useState } from "react";
import { ChartFrame } from "../../../kit/charts/ChartFrame";
import { formatCount, formatTime } from "../../../kit/charts/chart";
import { StackedBars } from "../../../kit/charts/StackedBars";
import { useFormat, useText } from "../../../kit/i18n";
import type { LiveOverviewDto } from "@bunnery/security/control/contract";
import { useLiveMessages, useLiveTopic } from "../../live/hooks";
import { rangeBuckets, readSeries } from "../api";
import { ACTION_SERIES, actionGroup, REFUSING } from "../actions";
import { useAnalyticsView } from "../context";
import { Panel } from "../Panel";
import { endsNow, TIER_MS } from "../range";
import { ANALYTICS_SERIES_TEXT } from "../seriesText";
import { usePanelQuery } from "../usePanelQuery";
import { TRAFFIC_TEXT } from "./trafficText";

/** The dry run's line (its label a message's key). */
const DRY = {
  key: "dryrun",
  label: "dryRun",
  tone: "dryrun",
} as const;

/** See the module's description. */
export function Traffic() {
  const t = useText(TRAFFIC_TEXT);
  const ts = useText(ANALYTICS_SERIES_TEXT);
  const f = useFormat();
  // The series and the dry run's line, named in the locale shown.
  const [shown, dryLine] = useMemo(
    () =>
      [
        ACTION_SERIES.map((each) => ({ ...each, label: ts(each.label) })),
        { ...DRY, label: ts(DRY.label) },
      ] as const,
    [ts],
  );
  const { range } = useAnalyticsView();
  const requests = usePanelQuery(
    "traffic.requests",
    (c) => readSeries(c, "requests"),
    { liveMs: 60_000 },
  );
  const dry = usePanelQuery(
    "traffic.dry",
    (c) => readSeries(c, "rules", { dryRun: "true" }),
    { liveMs: 60_000 },
  );
  // The live counts since the last read, by action group.
  const [liveCounts, setLive] = useState<{
    readonly since: number;
    readonly counts: Readonly<Record<string, number>>;
  }>({
    since: 0,
    counts: {},
  });
  const live = endsNow(range);
  useLiveTopic("overview", live);
  useLiveMessages(["overview"], (data) => {
    if (!live) return;
    const message = data as LiveOverviewDto;
    setLive((current) => {
      const read = requests.dataUpdatedAt;
      const counts = current.since === read ? { ...current.counts } : {};
      for (const [action, value] of Object.entries(message.requests)) {
        const group = actionGroup(action);
        counts[group] = (counts[group] ?? 0) + value;
      }
      return { since: read, counts };
    });
  });
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-traffic"
      states={[requests, dry]}
    >
      {() => {
        const buckets = new Map<number, Record<string, number>>();
        for (const point of requests.data!.points) {
          const values = buckets.get(point.at) ?? {};
          const group = actionGroup(point.dims.action ?? "");
          values[group] = (values[group] ?? 0) + point.value;
          buckets.set(point.at, values);
        }
        for (const point of dry.data!.points) {
          if (!REFUSING.has(point.dims.action ?? "")) continue;
          const values = buckets.get(point.at) ?? {};
          values[DRY.key] = (values[DRY.key] ?? 0) + point.value;
          buckets.set(point.at, values);
        }
        // Every bucket of the range, the read's, an empty one at 0 (#933).
        const points: StackedBarsPoint[] = rangeBuckets(
          range,
          requests.data!.tier,
          requests.dataUpdatedAt,
          buckets.keys(),
        ).map((at) => ({ at, values: buckets.get(at) ?? {} }));
        const last = points.at(-1);
        if (last !== undefined && liveCounts.since === requests.dataUpdatedAt) {
          const values = { ...last.values };
          for (const [group, value] of Object.entries(liveCounts.counts))
            values[group] = (values[group] ?? 0) + value;
          points[points.length - 1] = { at: last.at, values };
        }
        const total = (key: string) =>
          points.reduce((sum, point) => sum + (point.values[key] ?? 0), 0);
        const all = ACTION_SERIES.reduce(
          (sum, series) => sum + total(series.key),
          0,
        );
        const requestsAt = (point: StackedBarsPoint) =>
          ACTION_SERIES.reduce(
            (sum, series) => sum + (point.values[series.key] ?? 0),
            0,
          );
        const busiest = points.reduce<StackedBarsPoint | undefined>(
          (best, point) =>
            best === undefined || requestsAt(point) > requestsAt(best)
              ? point
              : best,
          undefined,
        );
        return (
          <ChartFrame
            title={t("chartTitle")}
            summary={`${t("summary", {
              all: Math.round(all),
              allow: Math.round(total("allow")),
              log: Math.round(total("log")),
              delay: Math.round(total("delay")),
              challenge: Math.round(total("challenge")),
              block: Math.round(total("block")),
              dryRun: Math.round(total(DRY.key)),
            })}${
              busiest === undefined || all === 0
                ? ""
                : ` ${t("busiest", {
                    tier: requests.data!.tier,
                    count: points.length,
                    time: formatTime(busiest.at, f.locale),
                    requests: Math.round(requestsAt(busiest)),
                  })}`
            }`}
            series={[...shown, dryLine]}
            columns={[
              t("timeColumn"),
              ...shown.map((each) => each.label),
              dryLine.label,
            ]}
            rows={points.map((point) => [
              formatTime(point.at, f.locale),
              ...ACTION_SERIES.map((each) =>
                formatCount(point.values[each.key] ?? 0, f.locale),
              ),
              formatCount(point.values[DRY.key] ?? 0, f.locale),
            ])}
            empty={points.length === 0 || (all === 0 && total(DRY.key) === 0)}
            testId="traffic-chart"
          >
            <StackedBars
              series={shown}
              points={points}
              bucketMs={TIER_MS[requests.data!.tier]}
              overlay={dryLine}
            />
          </ChartFrame>
        );
      }}
    </Panel>
  );
}
