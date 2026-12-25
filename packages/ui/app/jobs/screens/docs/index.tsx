/**
 * The API documentation: a landing page linking the HTTP reference (OpenAPI)
 * and the WebSocket reference (AsyncAPI), each shown only when the API serves
 * that document (`meta.docs`). Routed from `routes.tsx` under `/docs`.
 */
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { useText } from "../../../kit/i18n";
import { useMeta } from "../../meta/hooks";
import { Link } from "../../router";
import { DOCS_TEXT } from "./text";

export { HttpDocsScreen } from "./http";
export { WsDocsScreen } from "./ws";

/** `/docs`: what documentation this API serves. */
export function DocsHomeScreen() {
  const t = useText(DOCS_TEXT);
  const { docs } = useMeta();
  return (
    <div
      className="screen"
      data-testid="docs-home"
    >
      <PageHeader title={t("title")} />
      {docs === null ? (
        <EmptyState
          title={t("noneTitle")}
          description={t("noneDescription")}
        />
      ) : (
        <div className="docs-home">
          <Card title={t("httpTitle")}>
            <p>{t("httpDescription")}</p>
            <Link to="/docs/http">{t("httpOpen")}</Link>
          </Card>
          {docs.asyncapi !== undefined && (
            <Card title={t("wsTitle")}>
              <p>{t("wsDescription")}</p>
              <Link to="/docs/ws">{t("wsOpen")}</Link>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
