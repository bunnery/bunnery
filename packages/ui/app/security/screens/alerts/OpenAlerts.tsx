/**
 * The alerts open now (`GET /alerts/open`, read-only: an alert closes when
 * its rule's condition stops holding), for the rules the operator may
 * read; polled.
 */
import { EmptyState } from "../../../kit/components/EmptyState";
import { Table } from "../../../kit/components/Table";
import { useQuery } from "@tanstack/react-query";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { scopeLabel } from "../../scope/scope";
import { alertKeys } from "./alertQueries";
import { OPEN_ALERTS_TEXT } from "./text";

/** See the module's description. */
export function OpenAlerts({ scope }: { scope: string }) {
  const t = useText(OPEN_ALERTS_TEXT);
  const { client } = useSecurityClient();
  const open = useQuery({
    queryKey: alertKeys.open(),
    refetchInterval: 15_000,
    queryFn: ({ signal }) => dataOf(client.get("/alerts/open", { signal })),
  });
  if (open.isError) {
    return (
      <ErrorView
        error={open.error}
        title={t("loadFailed")}
        onRetry={() => void open.refetch()}
      />
    );
  }
  const items = open.data?.items ?? [];
  return (
    <section
      aria-label={t("label")}
      data-testid="alerts-open"
    >
      <p className="muted">{t("intro")}</p>
      {open.data !== undefined && items.length === 0 ? (
        <div data-testid="alerts-open-none">
          <EmptyState
            title={t("emptyTitle")}
            description={t("emptyDescription")}
          />
        </div>
      ) : (
        <Table label={t("label")}>
          <thead>
            <tr>
              <th scope="col">{t("ruleHeader")}</th>
              <th scope="col">{t("scopeHeader")}</th>
              <th scope="col">{t("sinceHeader")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((alert) => (
              <tr
                key={`${alert.rule}-${alert.since}`}
                data-testid="alert-open-row"
              >
                <td>
                  <Link
                    to={`/alerts/rules/${encodeURIComponent(alert.rule)}?scope=${encodeURIComponent(scope)}`}
                  >
                    {alert.rule}
                  </Link>
                </td>
                <td>{scopeLabel(alert.scope)}</td>
                <td>{when(alert.since)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}
