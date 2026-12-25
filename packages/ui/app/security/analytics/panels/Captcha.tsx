/**
 * The CAPTCHA panel: each provider's checks (passed, failed, unavailable
 * and escalated, from the `captcha` counter), the failures and outages by
 * reason (`captcha.reason`), and a histogram of the scores per provider and
 * action (`captcha.score`), whose bars count the answers up to each score.
 * A key over its quota shows as one bar at 0.9.
 */
import type { BarItem } from "../../../kit/charts/BarList";
import type { ChartTone } from "../../../kit/charts/chart";
import type { SeriesDto } from "../api";
import { BarList } from "../../../kit/charts/BarList";
import { ChartFrame } from "../../../kit/charts/ChartFrame";
import { formatCount } from "../../../kit/charts/chart";
import { useText } from "../../../kit/i18n/context";
import { CAPTCHA_STATUS_TEXT } from "../../captcha/text";
import { readSeries } from "../api";
import { SCORE_BUCKETS } from "../captchaBuckets";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";

/** The outcomes, in order, with their tone. */
const OUTCOMES = [
  ["passed", "allow"],
  ["failed", "block"],
  ["unavailable", "delay"],
  ["escalated", "challenge"],
] as const satisfies readonly (readonly [string, ChartTone])[];

/** The most score histograms shown, the busiest first. */
const MAX_HISTOGRAMS = 6;

/** `series` summed by the values of `dims`, joined by a NUL. */
function sumByDims(
  series: SeriesDto,
  dims: readonly string[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const point of series.points) {
    const key = dims.map((dim) => point.dims[dim] ?? "(none)").join("\u0000");
    out.set(key, (out.get(key) ?? 0) + point.value);
  }
  return out;
}

/** See the module's description. */
export function Captcha() {
  const t = useText(CAPTCHA_STATUS_TEXT);
  const outcomes = usePanelQuery("captcha.outcomes", (c) =>
    readSeries(c, "captcha"),
  );
  const reasons = usePanelQuery("captcha.reasons", (c) =>
    readSeries(c, "captcha.reason"),
  );
  const scores = usePanelQuery("captcha.scores", (c) =>
    readSeries(c, "captcha.score"),
  );
  return (
    <Panel
      title={t("panelTitle")}
      testId="panel-captcha"
      states={[outcomes, reasons, scores]}
    >
      {() => {
        const byOutcome = sumByDims(outcomes.data!, ["provider", "outcome"]);
        const providers = new Map<string, Record<string, number>>();
        for (const [key, value] of byOutcome) {
          const [provider = "", outcome = ""] = key.split("\u0000");
          const counts = providers.get(provider) ?? {};
          counts[outcome] = (counts[outcome] ?? 0) + value;
          providers.set(provider, counts);
        }
        const outcomeItems: BarItem[] = [...providers]
          .map(([provider, counts]) => ({
            key: provider,
            label: provider,
            parts: OUTCOMES.map(([outcome, tone]) => ({
              tone,
              value: counts[outcome] ?? 0,
            })),
            text: OUTCOMES.map(([outcome]) =>
              formatCount(counts[outcome] ?? 0),
            ).join(" / "),
          }))
          .sort(
            (a, b) =>
              b.parts.reduce((s, p) => s + p.value, 0) -
              a.parts.reduce((s, p) => s + p.value, 0),
          );
        const reasonItems: BarItem[] = [
          ...sumByDims(reasons.data!, ["provider", "reason"]),
        ]
          .sort((a, b) => b[1] - a[1])
          .map(([key, value]) => {
            const [provider = "", reason = ""] = key.split("\u0000");
            return {
              key,
              label: t("reasonLine", { provider, reason }),
              parts: [
                { tone: reason === "unavailable" ? "delay" : "block", value },
              ],
            };
          });
        const histograms = new Map<string, Map<string, number>>();
        for (const [key, value] of sumByDims(scores.data!, [
          "provider",
          "action",
          "le",
        ])) {
          const [provider = "", action = "", le = ""] = key.split("\u0000");
          const group = `${provider}\u0000${action}`;
          const buckets = histograms.get(group) ?? new Map<string, number>();
          buckets.set(le, (buckets.get(le) ?? 0) + value);
          histograms.set(group, buckets);
        }
        const groups = [...histograms]
          .map(([group, buckets]) => ({
            group,
            buckets,
            total: [...buckets.values()].reduce((a, b) => a + b, 0),
          }))
          .sort((a, b) => b.total - a.total)
          .slice(0, MAX_HISTOGRAMS);
        return (
          <div className="captcha-panel">
            <ChartFrame
              title={t("outcomesTitle")}
              summary={
                outcomeItems.length === 0
                  ? t("outcomesNone")
                  : outcomeItems
                      .map((item) =>
                        t("outcomesLine", {
                          provider: item.label,
                          passed: formatCount(item.parts[0]!.value),
                          failed: formatCount(item.parts[1]!.value),
                          unavailable: formatCount(item.parts[2]!.value),
                          escalated: formatCount(item.parts[3]!.value),
                        }),
                      )
                      .join("; ")
              }
              columns={[t("colProvider"), t("colOutcomes")]}
              rows={outcomeItems.map((item) => [item.label, item.text])}
              empty={outcomeItems.length === 0}
              emptyText={t("outcomesNone")}
              testId="captcha-outcomes"
              series={OUTCOMES.map(([outcome, tone]) => ({
                key: outcome,
                label:
                  outcome === "passed"
                    ? t("outcomePassed")
                    : outcome === "failed"
                      ? t("outcomeFailed")
                      : outcome === "unavailable"
                        ? t("outcomeUnavailable")
                        : t("outcomeEscalated"),
                tone,
              }))}
            >
              <BarList items={outcomeItems} />
            </ChartFrame>
            <ChartFrame
              title={t("reasonsTitle")}
              summary={
                reasonItems.length === 0
                  ? t("reasonsNone")
                  : reasonItems
                      .map(
                        (item) =>
                          `${item.label} ${formatCount(item.parts[0]!.value)}`,
                      )
                      .join("; ")
              }
              columns={[t("colReason"), t("colCount")]}
              rows={reasonItems.map((item) => [
                item.label,
                formatCount(item.parts[0]!.value),
              ])}
              empty={reasonItems.length === 0}
              emptyText={t("reasonsNone")}
              testId="captcha-reasons"
            >
              <BarList items={reasonItems} />
            </ChartFrame>
            <section
              className="captcha-scores"
              aria-labelledby="captcha-scores-title"
              data-testid="captcha-scores"
            >
              <h3
                id="captcha-scores-title"
                className="captcha-scores-title"
              >
                {t("scoresTitle")}
              </h3>
              <p className="muted">{t("scoresHint")}</p>
              {groups.length === 0 ? (
                <p className="chart-empty">{t("scoresNone")}</p>
              ) : (
                <div className="captcha-histograms">
                  {groups.map(({ group, buckets }) => {
                    const [provider = "", action = ""] = group.split("\u0000");
                    const title =
                      action === "(none)"
                        ? t("scoresOfNoAction", { provider })
                        : t("scoresOf", { provider, action });
                    const items: BarItem[] = SCORE_BUCKETS.map((le) => ({
                      key: le,
                      label: le,
                      parts: [
                        {
                          tone: Number(le) <= 0.3 ? "block" : "allow",
                          value: buckets.get(le) ?? 0,
                        },
                      ],
                    }));
                    return (
                      <ChartFrame
                        key={group}
                        title={title}
                        summary={items
                          .filter((item) => item.parts[0]!.value > 0)
                          .map((item) =>
                            t("bucketLine", {
                              le: item.label,
                              count: formatCount(item.parts[0]!.value),
                            }),
                          )
                          .join("; ")}
                        columns={[t("colBucket"), t("colCount")]}
                        rows={items.map((item) => [
                          item.label,
                          formatCount(item.parts[0]!.value),
                        ])}
                        testId={`captcha-scores-${provider}-${action}`}
                      >
                        <BarList items={items} />
                      </ChartFrame>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        );
      }}
    </Panel>
  );
}
