/**
 * Per-rule hits (ui.md §7, PR-U2): each rule's hits, blocks, dry-run
 * would-blocks and false-positive reports, sortable, with its trend over
 * every bucket of the range (one with no hit at 0, #933). A rule id naming
 * an account comes redacted for a viewer (the server's).
 */
import { useState } from "react";
import { Table } from "../../../kit/components/Table";
import { formatCount } from "../../../kit/charts/chart";
import { Sparkline } from "../../../kit/charts/Sparkline";
import { useFormat, useText } from "../../../kit/i18n";
import { rangeBuckets, readSeries, readTop } from "../api";
import { REFUSING } from "../actions";
import { useAnalyticsView } from "../context";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { RULE_HITS_TEXT } from "./ruleHitsText";

/** A rule's row. */
interface RuleRow {
  readonly rule: string;
  hits: number;
  blocks: number;
  wouldBlock: number;
  falsePositives: number;
  readonly trend: Map<number, number>;
}

/** The sortable columns. */
type SortKey = "hits" | "blocks" | "wouldBlock" | "falsePositives";

/** How each column reads: its message. */
const COLUMNS: readonly [SortKey, keyof typeof RULE_HITS_TEXT.messages][] = [
  ["hits", "hitsColumn"],
  ["blocks", "blocksColumn"],
  ["wouldBlock", "wouldBlockColumn"],
  ["falsePositives", "falsePositivesColumn"],
];

/** See the module's description. */
export function RuleHits() {
  const t = useText(RULE_HITS_TEXT);
  const f = useFormat();
  const { range } = useAnalyticsView();
  const series = usePanelQuery("rules.series", (c) => readSeries(c, "rules"));
  const reports = usePanelQuery("rules.fp", (c) =>
    readTop(c, "rules.false-positive", {}, 100),
  );
  const [sort, setSort] = useState<SortKey>("hits");
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-rules"
      states={[series, reports]}
    >
      {() => {
        const rows = new Map<string, RuleRow>();
        const of = (rule: string) => {
          let row = rows.get(rule);
          if (row === undefined) {
            row = {
              rule,
              hits: 0,
              blocks: 0,
              wouldBlock: 0,
              falsePositives: 0,
              trend: new Map(),
            };
            rows.set(rule, row);
          }
          return row;
        };
        for (const point of series.data!.points) {
          const row = of(point.dims.rule ?? t("noRule"));
          row.hits += point.value;
          row.trend.set(point.at, (row.trend.get(point.at) ?? 0) + point.value);
          if (REFUSING.has(point.dims.action ?? "")) {
            if (point.dims.dryRun === "true") row.wouldBlock += point.value;
            else row.blocks += point.value;
          }
        }
        for (const report of reports.data!.rows)
          of(report.dims.rule ?? t("noRule")).falsePositives += report.value;
        const buckets = rangeBuckets(
          range,
          series.data!.tier,
          series.dataUpdatedAt,
          series.data!.points.map((point) => point.at),
        );
        const sorted = [...rows.values()].sort(
          (a, b) => b[sort] - a[sort] || a.rule.localeCompare(b.rule),
        );
        if (sorted.length === 0)
          return <p className="chart-empty">{t("empty")}</p>;
        return (
          <Table label={t("title")}>
            <thead>
              <tr>
                <th scope="col">{t("ruleColumn")}</th>
                {COLUMNS.map(([key, label]) => (
                  <th
                    key={key}
                    scope="col"
                    aria-sort={sort === key ? "descending" : "none"}
                  >
                    <button
                      type="button"
                      className="sort-button"
                      onClick={() => setSort(key)}
                    >
                      {t(label)}
                    </button>
                  </th>
                ))}
                <th scope="col">{t("trendColumn")}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.slice(0, 100).map((row) => (
                <tr key={row.rule}>
                  <td className="mono">{row.rule}</td>
                  <td>{formatCount(row.hits, f.locale)}</td>
                  <td>{formatCount(row.blocks, f.locale)}</td>
                  <td>{formatCount(row.wouldBlock, f.locale)}</td>
                  <td data-testid={`fp-${row.rule}`}>
                    {formatCount(row.falsePositives, f.locale)}
                  </td>
                  <td>
                    <Sparkline
                      values={buckets.map((at) => row.trend.get(at) ?? 0)}
                      label={t("trendLabel", { rule: row.rule })}
                      variant="bars"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        );
      }}
    </Panel>
  );
}
