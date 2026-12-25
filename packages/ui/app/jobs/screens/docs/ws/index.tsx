/**
 * The WebSocket API reference (AsyncAPI 3.0): `/docs/ws` and `/docs/ws/:item`.
 * The viewer is the package's (`@bunnery/ui/docs/embed`); this
 * wrapper fetches the document with the app's client and injects the app's
 * seams: the Events console for the try-it cards, the contract's address
 * rules, the permission probe, the limits vocabulary and the subprotocol the
 * client contract defaults to.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
// The screen's module, not `@bunnery/ui/docs/embed`, which imports the
// screens' stylesheets: the jobs embed brings none to its host's page.
import { WsReference } from "../../../../docs/screens/docs/ws/index";
import { docsKeys, getAsyncApiDocument } from "../../../api/docs";
import { Card } from "../../../../kit/components/Card";
import { EmptyState } from "../../../../kit/components/EmptyState";
import { PageHeader } from "../../../../kit/components/PageHeader";
import { ErrorView } from "../../../components/ErrorView";
import { Spinner } from "../../../../kit/components/Spinner";
import { useText } from "../../../../kit/i18n";
import { useApiClient } from "../../../context";
import { useNav } from "../../../layout/useNav";
import { useCanFn, useMeta } from "../../../meta/hooks";
import { Link } from "../../../router";
import { JOBS_ADDRESS } from "./address";
import { eventsConsole } from "./console";
import { DEFAULT_SUBPROTOCOL, isKnownAction } from "./links";
import { LIMIT_INFO } from "./limits";
import { DOCS_WS_TEXT } from "../text";

/** `/docs/ws[/:item]`: the channels, operations and messages of the live-events socket. */
export function WsDocsScreen() {
  const t = useText(DOCS_WS_TEXT);
  const api = useApiClient();
  const meta = useMeta();
  const can = useCanFn();
  const consoleAvailable = useNav().some((entry) => entry.id === "events");
  const { docs } = meta;
  const path = docs?.asyncapi;
  const document = useQuery({
    queryKey: docsKeys.asyncapi(path ?? ""),
    queryFn: ({ signal }) => getAsyncApiDocument(api, path!, signal),
    enabled: path !== undefined,
    staleTime: Infinity,
  });
  // Built again when the language changes (`t` does), so its notes follow it.
  const console = useMemo(
    () => eventsConsole(meta.mode, consoleAvailable, t),
    [meta.mode, consoleAvailable, t],
  );

  let body;
  if (path === undefined) {
    body = (
      <>
        <PageHeader title={t("title")} />
        <EmptyState
          title={t("noneTitle")}
          description={t("noneDescription")}
          action={<Link to="/docs">{t("back")}</Link>}
        />
      </>
    );
  } else if (document.data) {
    body = (
      <WsReference
        document={document.data}
        defaultSubprotocol={DEFAULT_SUBPROTOCOL}
        limitsInfo={LIMIT_INFO}
        console={console}
        address={JOBS_ADDRESS}
        probe={(action) => (isKnownAction(action) ? can(action) : undefined)}
        pathBase="/docs"
      />
    );
  } else if (document.error) {
    body = (
      <>
        <PageHeader title={t("title")} />
        <ErrorView
          error={document.error}
          title={t("loadFailed")}
          onRetry={() => void document.refetch()}
        />
      </>
    );
  } else {
    body = (
      <>
        <PageHeader title={t("title")} />
        <Card>
          <Spinner
            label={t("loading")}
            showLabel
          />
        </Card>
      </>
    );
  }
  return (
    <div
      className="screen ws-docs"
      data-testid="ws-docs"
    >
      {body}
    </div>
  );
}
