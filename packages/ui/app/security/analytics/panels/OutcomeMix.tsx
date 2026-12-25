/** The outcome mix (ui.md §7, PR-U2): each action's share, and each status class's. */
import { BarList } from "../../../kit/charts/BarList";
import { ChartFrame } from "../../../kit/charts/ChartFrame";
import type { Text } from "../../../kit/i18n";
import { formatShare } from "../../../kit/charts/chart";
import { useFormat, useText } from "../../../kit/i18n";
import { MISSING_DIM, readSeries, sumBy } from "../api";
import { actionGroup, toneOf } from "../actions";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { OUTCOME_MIX_TEXT } from "./outcomeMixText";

/** Bars of `counts`, each with its share. */
function shares(
  counts: Map<string, number>,
  tone: (key: string) => ReturnType<typeof toneOf>,
  t: Text<typeof OUTCOME_MIX_TEXT.messages>,
  locale: string,
) {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  return {
    total,
    items: sorted.map(([key, value]) => ({
      key,
      label: key === MISSING_DIM ? t("noValue") : key,
      parts: [{ tone: tone(key), value }],
      text: t("share", {
        share: formatShare(total === 0 ? 0 : value / total, locale),
        count: Math.round(value),
      }),
    })),
  };
}

/** See the module's description. */
export function OutcomeMix() {
  const t = useText(OUTCOME_MIX_TEXT);
  const f = useFormat();
  const requests = usePanelQuery("mix.requests", (c) =>
    readSeries(c, "requests"),
  );
  const responses = usePanelQuery("mix.responses", (c) =>
    readSeries(c, "responses"),
  );
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-outcomes"
      states={[requests, responses]}
    >
      {() => {
        const actions = shares(
          sumBy(requests.data!, "action"),
          (action) => toneOf(actionGroup(action)),
          t,
          f.locale,
        );
        const classes = shares(
          sumBy(responses.data!, "class"),
          (klass) =>
            klass.startsWith("5") || klass.startsWith("4")
              ? "block"
              : klass.startsWith("3")
                ? "log"
                : "allow",
          t,
          f.locale,
        );
        const table = (items: typeof actions.items) =>
          items.map((item) => [item.label, item.text]);
        return (
          <div className="outcome-mix">
            <ChartFrame
              title={t("byAction")}
              summary={
                actions.items
                  .map((item) =>
                    t("summaryItem", { label: item.label, share: item.text }),
                  )
                  .join("; ") || t("noRequests")
              }
              columns={[t("actionColumn"), t("shareColumn")]}
              rows={table(actions.items)}
              empty={actions.total === 0}
              testId="mix-actions"
            >
              <BarList items={actions.items} />
            </ChartFrame>
            <ChartFrame
              title={t("byClass")}
              summary={
                classes.items
                  .map((item) =>
                    t("summaryItem", { label: item.label, share: item.text }),
                  )
                  .join("; ") || t("noAnswers")
              }
              columns={[t("classColumn"), t("shareColumn")]}
              rows={table(classes.items)}
              empty={classes.total === 0}
              testId="mix-classes"
            >
              <BarList items={classes.items} />
            </ChartFrame>
          </div>
        );
      }}
    </Panel>
  );
}
