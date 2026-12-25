/**
 * The crawler conflicts a scope's agents report (layers.md L3.2, PR-AN2),
 * for the crawler tab and the publish dialog: each crawler with the entry
 * or ban covering one of its published ranges, and the services reporting
 * it. Only the agents hold the ranges, so the list is of what is
 * published: a draft's new conflicts appear only after it is published.
 */
import type { ConflictReport } from "./crawlers";
import { useText } from "../../../kit/i18n";
import { scopeLabel } from "../../scope/scope";
import { codeTag, strongTag } from "./tags";
import { POLICY_CONFLICTS_TEXT } from "./text";

/** Props of {@link ConflictList}. */
export interface ConflictListProps {
  /** What the agents report. */
  report: ConflictReport;
  /** A test id. */
  testId?: string;
}

/** The services reporting a conflict, by name, comma-separated. */
function servicesOf(services: readonly string[]): string {
  return services.map((s) => scopeLabel(`service:${s}`)).join(", ");
}

/** See the module's description. */
export function ConflictList({ report, testId }: ConflictListProps) {
  const t = useText(POLICY_CONFLICTS_TEXT);
  return (
    <div
      className="policy-conflicts"
      data-testid={testId}
      role={report.conflicts.length > 0 ? "alert" : undefined}
    >
      {report.agents === 0 ? (
        <p className="muted">{t("noAgents")}</p>
      ) : report.conflicts.length === 0 ? (
        <p data-testid="crawler-conflicts-none">
          {t("none", { count: report.reporting })}
        </p>
      ) : (
        <ul>
          {report.conflicts.map((conflict) => (
            <li
              key={`${conflict.crawler}:${conflict.entry ?? ""}:${conflict.ban ?? ""}`}
              data-testid="crawler-conflict"
            >
              {conflict.entry === undefined
                ? t.rich("ban", {
                    crawler: conflict.crawler,
                    ban: conflict.ban ?? "",
                    range: conflict.range,
                    services: servicesOf(conflict.services),
                    strong: strongTag,
                    code: codeTag,
                  })
                : t.rich("entry", {
                    crawler: conflict.crawler,
                    entry: conflict.entry,
                    range: conflict.range,
                    services: servicesOf(conflict.services),
                    strong: strongTag,
                    code: codeTag,
                  })}
            </li>
          ))}
        </ul>
      )}
      {report.truncated ? <p className="muted">{t("truncated")}</p> : null}
      <p
        className="muted"
        data-testid="crawler-conflicts-note"
      >
        {t("note")}
      </p>
    </div>
  );
}
