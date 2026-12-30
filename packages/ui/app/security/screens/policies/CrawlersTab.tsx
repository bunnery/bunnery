/**
 * The crawler allowance's tab (ui.md §3, layers.md L3.2), hand-built: the
 * conflicts the agents report at the top, a switch per registry crawler
 * (and per custom one) with its origin like any field, then the
 * allowance's other settings, and each verified crawler's traffic over the
 * last 24 hours (requests, 404s, 429s from its own limit, and what its
 * allowance lifted) with the spoofed claimants. AI crawlers are not in the
 * registry: one is added as a custom crawler, off until allowed.
 */
import type { SchemaNode } from "./schema";
import { Card } from "../../../kit/components/Card";
import { useFormat, useText } from "../../../kit/i18n";
import { ErrorView } from "../../components/ErrorView";
import { useCan, useGlobalCanFn } from "../../meta/hooks";
import { ConflictList } from "./ConflictList";
import {
  CRAWLER_OUTCOMES,
  CRAWLER_REGISTRY,
  DEFAULT_ALLOWED,
  useCrawlerConflicts,
  useCrawlerSeries,
} from "./crawlers";
import { usePolicyEditor } from "./editorContext";
import { InheritedField, SchemaFields } from "./fields";
import type { PolicyJson } from "./paths";
import { getAt, isObject } from "./paths";
import { CRAWLERS_TEXT } from "./text";

/** How each outcome reads in the table's head: its message's key. */
const OUTCOME_LABELS = {
  request: "outcomeRequest",
  "not-found": "outcomeNotFound",
  limited: "outcomeLimited",
  probe: "outcomeProbe",
  honeypot: "outcomeHoneypot",
  spoofed: "outcomeSpoofed",
} as const satisfies Record<
  (typeof CRAWLER_OUTCOMES)[number],
  keyof typeof CRAWLERS_TEXT.messages
>;

/** Props of {@link CrawlersTab}. */
export interface CrawlersTabProps {
  /** The `crawlers` node of the policy's schema. */
  node: SchemaNode;
}

/** The custom crawlers' ids, from the working policy or the effective one. */
function customIds(...policies: (PolicyJson | undefined)[]): string[] {
  const ids = new Set<string>();
  for (const policy of policies) {
    const custom = getAt(policy, ["crawlers", "custom"]);
    if (!Array.isArray(custom)) continue;
    for (const crawler of custom) {
      if (isObject(crawler) && typeof crawler.id === "string")
        ids.add(crawler.id);
    }
  }
  return [...ids];
}

/** See the module's description. */
export function CrawlersTab({ node }: CrawlersTabProps) {
  const editor = usePolicyEditor();
  const t = useText(CRAWLERS_TEXT);
  const f = useFormat();
  const canAgents = useGlobalCanFn()("agents:read");
  const canAnalytics = useCan("analytics:read");
  const conflicts = useCrawlerConflicts(editor.scope, canAgents);
  const series = useCrawlerSeries(editor.scope, canAnalytics);
  const custom = customIds(editor.working, editor.effective?.policy);
  return (
    <div
      className="policy-tab"
      data-testid="tab-crawlers"
    >
      {canAgents ? (
        <Card title={t("conflictsTitle")}>
          {conflicts.isError ? (
            <ErrorView
              error={conflicts.error}
              title={t("agentsFailed")}
              onRetry={() => void conflicts.refetch()}
            />
          ) : conflicts.data === undefined ? (
            <p className="muted">{t("readingAgents")}</p>
          ) : (
            <ConflictList
              report={conflicts.data}
              testId="crawler-conflicts"
            />
          )}
        </Card>
      ) : null}
      <Card title={t("allowedTitle")}>
        <InheritedField
          path={["crawlers", "allow"]}
          label={t("allowed")}
          hint={t(custom.length > 0 ? "allowedHintCustom" : "allowedHint")}
          control={{
            kind: "choices",
            values: [...CRAWLER_REGISTRY, ...custom],
          }}
          defaultValue={[...DEFAULT_ALLOWED]}
        />
        <SchemaFields
          node={node}
          path={["crawlers"]}
          skip={["allow"]}
        />
      </Card>
      {canAnalytics ? (
        <Card title={t("trafficTitle")}>
          {series.isError ? (
            <ErrorView
              error={series.error}
              title={t("seriesFailed")}
              onRetry={() => void series.refetch()}
            />
          ) : series.data === undefined ? (
            <p className="muted">{t("readingSeries")}</p>
          ) : (
            <>
              <table
                className="table"
                data-testid="crawler-series"
              >
                <caption className="visually-hidden">{t("caption")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("crawler")}</th>
                    {CRAWLER_OUTCOMES.map((outcome) => (
                      <th
                        key={outcome}
                        scope="col"
                      >
                        {t(OUTCOME_LABELS[outcome])}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {series.data.counts.map((row) => (
                    <tr
                      key={row.crawler}
                      data-testid={`crawler-series-${row.crawler}`}
                    >
                      <th scope="row">{row.crawler}</th>
                      {CRAWLER_OUTCOMES.map((outcome) => (
                        <td key={outcome}>{f.number(row.counts[outcome])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {series.data.counts.length === 0 ? (
                <p
                  className="muted"
                  data-testid="crawler-series-empty"
                >
                  {t("empty")}
                </p>
              ) : null}
              <p data-testid="crawler-spoofed">
                {t("spoofed", { count: series.data.spoofed })}
              </p>
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}
