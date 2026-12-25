/**
 * Identifier patterns (ui.md §7, PR-AN's counters, PR-U2): each pattern's
 * hits and its last hit; choosing one lists the addresses it tripped. A
 * pattern id naming an account comes redacted for a viewer (the server's).
 */
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Table } from "../../../kit/components/Table";
import { formatCount, formatTime } from "../../../kit/charts/chart";
import { useFormat, useText } from "../../../kit/i18n";
import { readSeries, readTop } from "../api";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { PATTERNS_TEXT } from "./patternsText";

/** See the module's description. */
export function Patterns() {
  const t = useText(PATTERNS_TEXT);
  const f = useFormat();
  const series = usePanelQuery(
    "patterns.series",
    (c) => readSeries(c, "patterns"),
    { liveMs: 5_000 },
  );
  const [open, setOpen] = useState<string | null>(null);
  const tripped = usePanelQuery(
    "patterns.tripped",
    (c) => readTop(c, "top.pattern", { kind: "ip", pattern: open ?? "" }, 10),
    { enabled: open !== null, key: [open], liveMs: 5_000 },
  );
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-patterns"
      states={[series, ...(open === null ? [] : [tripped])]}
    >
      {() => {
        const byPattern = new Map<string, { hits: number; last: number }>();
        for (const point of series.data!.points) {
          const pattern = point.dims.pattern ?? t("noPattern");
          const entry = byPattern.get(pattern) ?? { hits: 0, last: 0 };
          entry.hits += point.value;
          if (point.value > 0) entry.last = Math.max(entry.last, point.at);
          byPattern.set(pattern, entry);
        }
        const rows = [...byPattern].sort((a, b) => b[1].hits - a[1].hits);
        if (rows.length === 0)
          return <p className="chart-empty">{t("empty")}</p>;
        return (
          <>
            <Table label={t("tableLabel")}>
              <thead>
                <tr>
                  <th scope="col">{t("patternColumn")}</th>
                  <th scope="col">{t("hitsColumn")}</th>
                  <th scope="col">{t("lastHitColumn")}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t("addresses")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([pattern, entry]) => (
                  <tr key={pattern}>
                    <td className="mono">{pattern}</td>
                    <td>{formatCount(entry.hits, f.locale)}</td>
                    <td>
                      {entry.last === 0
                        ? t("none")
                        : formatTime(entry.last, f.locale)}
                    </td>
                    <td>
                      <Button
                        variant="ghost"
                        aria-expanded={open === pattern}
                        onClick={() =>
                          setOpen(open === pattern ? null : pattern)
                        }
                      >
                        {t("addresses")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {open === null || tripped.data === undefined ? null : (
              <Table label={t("trippedLabel", { pattern: open })}>
                <thead>
                  <tr>
                    <th scope="col">{t("addressColumn")}</th>
                    <th scope="col">{t("hitsColumn")}</th>
                  </tr>
                </thead>
                <tbody>
                  {tripped.data.rows.map((row) => (
                    <tr key={row.dims.subject}>
                      <td className="mono">{row.dims.subject}</td>
                      <td>{formatCount(row.value, f.locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </>
        );
      }}
    </Panel>
  );
}
