/**
 * The viewer: loads the one document the mount is configured with
 * (`config.documentUrl`), reads from it whether it is an OpenAPI 3.1 or an
 * AsyncAPI 3.0 document, and routes to the matching reference — `/http[…]`
 * or `/ws[…]`, with `/` redirecting to it.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useText } from "../../../kit/i18n/context";
import { defineMessages } from "../../../kit/i18n/define";
import { createDocsClient } from "../../api/client";
import { documentKind, docsKeys, getDocument } from "../../api/docs";
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { Spinner } from "../../../kit/components/Spinner";
import { useDocsFetch, useDocsUiConfig } from "../../context";
import { Navigate, Link, Routes } from "../../router";
import type { RouteDef } from "../../routing";
import { DocumentContext, useDocument } from "./document";
import { HttpReference } from "./http";
import { WsReference } from "./ws";

export type { LoadedDocument } from "./document";

/** The viewer's own words: loading the document, and the pages it cannot show. */
const VIEWER_TEXT = defineMessages("docs.viewer", {
  /** The heading when an HTTP page is asked of a document that is not OpenAPI. */
  noHttpTitle: "No HTTP documentation",
  /** The description below that heading. */
  noHttpBody: "This document is not an OpenAPI document.",
  /** The heading when a WebSocket page is asked of a document that is not AsyncAPI. */
  noWsTitle: "No WebSocket documentation",
  /** The description below that heading. */
  noWsBody: "This document is not an AsyncAPI document.",
  /** The spinner's label while the document loads. */
  loading: "Loading the API document",
  /** The heading when the document fails to load. */
  loadFailed: "Could not load the API document",
  /** The heading when the document is neither OpenAPI nor AsyncAPI. */
  unknownTitle: "Not a document this viewer can show",
  /** The description below that heading; `openapi` and `asyncapi` are the documents' field names, kept as they are. */
  unknownBody:
    "The document carries neither an `openapi` nor an `asyncapi` field. This viewer shows an OpenAPI 3.1 or an AsyncAPI 3.0 document.",
  /** The heading of the viewer's 404. */
  notFoundTitle: "Page not found",
  /** The description below that heading. */
  notFoundBody: "This page is not part of the API documentation.",
  /** The 404's link to the documentation's first page. */
  backHome: "Back to the documentation",
});

/** `/http[…]` for an OpenAPI document; anything else is told there is none. */
function HttpRoute() {
  const t = useText(VIEWER_TEXT);
  const { doc, kind } = useDocument();
  if (kind !== "openapi") {
    return (
      <div className="screen">
        <EmptyState
          headingLevel={1}
          title={t("noHttpTitle")}
          description={t("noHttpBody")}
        />
      </div>
    );
  }
  return <HttpReference doc={doc} />;
}

/** `/ws[…]` for an AsyncAPI document; anything else is told there is none. */
function WsRoute() {
  const t = useText(VIEWER_TEXT);
  const { doc, kind } = useDocument();
  if (kind !== "asyncapi") {
    return (
      <div className="screen">
        <EmptyState
          headingLevel={1}
          title={t("noWsTitle")}
          description={t("noWsBody")}
        />
      </div>
    );
  }
  return <WsReference document={doc} />;
}

/** `/`: straight to the one reference this viewer has. */
function Home() {
  const { kind } = useDocument();
  return <Navigate to={kind === "asyncapi" ? "/ws" : "/http"} />;
}

/** The route table: the reference's own pages under the mount. */
const ROUTES: readonly RouteDef[] = [
  { path: "/", element: <Home /> },
  { path: "/http", element: <HttpRoute /> },
  { path: "/http/:operationId", element: <HttpRoute /> },
  { path: "/ws", element: <WsRoute /> },
  { path: "/ws/:item", element: <WsRoute /> },
];

/** The viewer, once the document has loaded. */
export function DocsViewer({ children }: { children?: ReactNode }) {
  const t = useText(VIEWER_TEXT);
  const config = useDocsUiConfig();
  const fetcher = useDocsFetch();
  // The document URL is absolute or same-origin; the client sends it as it is.
  const client = useMemo(
    () =>
      createDocsClient({
        base: "",
        csrfHeader: config.csrfHeader,
        fetch: fetcher,
      }),
    [config.csrfHeader, fetcher],
  );
  const spec = useQuery({
    queryKey: docsKeys.document(config.documentUrl),
    queryFn: ({ signal }) => getDocument(client, config.documentUrl, signal),
    staleTime: Infinity,
  });

  if (spec.isPending) {
    return (
      <div className="screen">
        <Spinner
          label={t("loading")}
          showLabel
        />
      </div>
    );
  }
  if (spec.isError) {
    return (
      <div className="screen">
        <ErrorView
          headingLevel={1}
          error={spec.error}
          title={t("loadFailed")}
          onRetry={() => void spec.refetch()}
        />
      </div>
    );
  }
  const kind = documentKind(spec.data);
  if (kind === null) {
    return (
      <div className="screen">
        <EmptyState
          headingLevel={1}
          title={t("unknownTitle")}
          description={t("unknownBody")}
        />
      </div>
    );
  }
  return (
    <DocumentContext value={{ doc: spec.data, kind }}>
      {children ?? (
        <Routes
          routes={ROUTES}
          notFound={<DocsNotFound />}
        />
      )}
    </DocumentContext>
  );
}

/** The 404 for a client route the viewer does not have. */
export function DocsNotFound() {
  const t = useText(VIEWER_TEXT);
  return (
    <div className="screen">
      <Card>
        <EmptyState
          headingLevel={1}
          title={t("notFoundTitle")}
          description={t("notFoundBody")}
          action={<Link to="/">{t("backHome")}</Link>}
        />
      </Card>
    </div>
  );
}
