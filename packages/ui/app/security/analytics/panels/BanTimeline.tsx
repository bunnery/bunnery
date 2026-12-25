/**
 * The ban timeline (ui.md §7, PR-U2): bans made per bucket (a heat strip,
 * and their sources), bans lifted, and how many are in force now
 * (`bans:read`). Every bucket of the range is a cell and a row, one with no
 * ban made or lifted at 0 (#933: the answer holds only those with one).
 */
import { ChartFrame } from "../../../kit/charts/ChartFrame";
import {
  bucketStarts,
  formatCount,
  formatTime,
} from "../../../kit/charts/chart";
import { rangeBounds } from "../../../kit/range";
import { useFormat, useText } from "../../../kit/i18n";
import { HeatStrip } from "../../../kit/charts/HeatStrip";
import { readBanTimeline } from "../api";
import { useAnalyticsView } from "../context";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { BAN_TIMELINE_TEXT } from "./banTimelineText";

/** See the module's description. */
export function BanTimeline() {
  const t = useText(BAN_TIMELINE_TEXT);
  const f = useFormat();
  const { range } = useAnalyticsView();
  const timeline = usePanelQuery("bans.timeline", readBanTimeline);
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-bans"
      states={[timeline]}
    >
      {() => {
        const { points: given, active, truncated, bucketMs } = timeline.data!;
        // Every bucket of the range the read covered, an empty one at 0.
        const { from, to } = rangeBounds(range, timeline.dataUpdatedAt);
        const byAt = new Map(given.map((point) => [point.at, point]));
        const points = [
          ...new Set([...bucketStarts(from, to, bucketMs), ...byAt.keys()]),
        ]
          .sort((a, b) => a - b)
          .map((at) => byAt.get(at) ?? { at, created: {}, lifted: 0 });
        const made = points.map((point) =>
          Object.values(point.created).reduce((a, b) => a + b, 0),
        );
        const lifted = points.map((point) => point.lifted);
        const bySource = new Map<string, number>();
        for (const point of points) {
          for (const [source, count] of Object.entries(point.created)) {
            bySource.set(source, (bySource.get(source) ?? 0) + count);
          }
        }
        const totalMade = made.reduce((a, b) => a + b, 0);
        const totalLifted = lifted.reduce((a, b) => a + b, 0);
        const sources = [...bySource]
          .map(([source, count]) =>
            t("sourceCount", { count: Math.round(count), source }),
          )
          .join(", ");
        const summary = t(sources === "" ? "summary" : "summarySources", {
          made: Math.round(totalMade),
          sources,
          lifted: Math.round(totalLifted),
        });
        return (
          <>
            <p
              className="panel-figure"
              data-testid="bans-active"
            >
              {t("active", { count: Math.round(active) })}
            </p>
            <ChartFrame
              title={t("chartTitle")}
              summary={truncated ? `${summary} ${t("truncated")}` : summary}
              columns={[t("timeColumn"), t("madeColumn"), t("liftedColumn")]}
              rows={points.map((point, index) => [
                formatTime(point.at, f.locale),
                formatCount(made[index] ?? 0, f.locale),
                formatCount(point.lifted, f.locale),
              ])}
              empty={totalMade === 0 && totalLifted === 0}
              emptyText={t("empty")}
              testId="bans-chart"
            >
              <HeatStrip
                values={made}
                tone="block"
              />
              <HeatStrip
                values={lifted}
                tone="allow"
              />
            </ChartFrame>
          </>
        );
      }}
    </Panel>
  );
}
