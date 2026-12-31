/**
 * The alert rules (README §9.3) the operator may read, a page at a time:
 * title, scope, severity, what it watches, its channels, on or off. With
 * `alerts:write` on the scope on screen, **New rule**.
 */
import { EmptyState } from "../../../kit/components/EmptyState";
import { Table } from "../../../kit/components/Table";
import { Toolbar } from "../../../kit/components/Toolbar";
import { useQuery } from "@tanstack/react-query";
import { useText } from "../../../kit/i18n";
import { Badge } from "../../../kit/components/Badge";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { scopeLabel } from "../../scope/scope";
import type { AlertRuleDto } from "./alertQueries";
import { alertKeys, ruleCondition, SEVERITY_TONE } from "./alertQueries";
import { describeCondition } from "./conditionForm";
import { ALERT_RULES_TEXT, ALERTS_TEXT } from "./text";

/** See the module's description. */
export function AlertRules({ scope }: { scope: string }) {
  const t = useText(ALERT_RULES_TEXT);
  const ta = useText(ALERTS_TEXT);
  const { client } = useSecurityClient();
  const position = useUrlCursor(50);
  const canWrite = useCan("alerts:write");
  const page = useQuery({
    queryKey: alertKeys.rules(position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/alerts/rules", {
          query: {
            limit: position.limit,
            ...(position.cursor === undefined
              ? {}
              : { cursor: position.cursor }),
          },
          signal,
        }),
      ),
  });
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  return (
    <section
      aria-label={t("label")}
      data-testid="alerts-rules"
    >
      {canWrite ? (
        <Toolbar
          label={t("actionsLabel")}
          actions={
            <Link
              className="btn btn-primary btn-sm"
              to={`/alerts/rules/new?${scopeQuery}`}
              data-testid="new-alert-rule"
            >
              {t("newRule")}
            </Link>
          }
        />
      ) : null}
      {page.isError ? (
        <ErrorView
          error={page.error}
          title={t("loadFailed")}
          onRetry={() => void page.refetch()}
        />
      ) : (
        <>
          <Table
            label={t("label")}
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="alert-rules-empty">
                  <EmptyState
                    title={t("emptyTitle")}
                    description={t("emptyDescription")}
                  />
                </div>
              ) : undefined
            }
          >
            <thead>
              <tr>
                <th scope="col">{t("ruleHeader")}</th>
                <th scope="col">{t("scopeHeader")}</th>
                <th scope="col">{t("severityHeader")}</th>
                <th scope="col">{t("watchesHeader")}</th>
                <th scope="col">{t("channelsHeader")}</th>
                <th scope="col">{t("stateHeader")}</th>
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((rule) => (
                <tr
                  key={rule.id}
                  data-testid="alert-rule-row"
                >
                  <td>
                    <Link
                      to={`/alerts/rules/${encodeURIComponent(rule.id)}?${scopeQuery}`}
                    >
                      {rule.title}
                    </Link>
                  </td>
                  <td>{scopeLabel(rule.scope)}</td>
                  <td>
                    <Badge tone={SEVERITY_TONE[rule.severity]}>
                      {ta("severity", { severity: rule.severity })}
                    </Badge>
                  </td>
                  <td>{describeRule(rule)}</td>
                  <td>{rule.channels.join(", ") || ta("none")}</td>
                  <td>{rule.enabled ? ta("on") : ta("off")}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <UrlPager
            position={position}
            page={page.data}
            label={t("pagerLabel")}
          />
        </>
      )}
    </section>
  );
}

/** A rule's condition in one line; a kind this UI does not know, by its name. */
function describeRule(rule: AlertRuleDto): string {
  const condition = ruleCondition(rule);
  if (condition !== undefined) return describeCondition(condition);
  const { type } = rule.condition;
  return typeof type === "string" ? type : "";
}
