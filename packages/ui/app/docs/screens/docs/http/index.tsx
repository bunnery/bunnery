/** The HTTP API reference (OpenAPI 3.1): `/http` and `/http/:operationId` under the mount. */
import type { ReactNode } from "react";
import type { DocsClient } from "../../../api/client";
import type { SpecDocument } from "../../../api/docs";
import type { PermissionProbe } from "../permissions";
import type { DocInfo, DocSection, DocTagGroup } from "./model";
import { useMemo, useState } from "react";
import { createDocsClient } from "../../../api/client";
import { Badge } from "../../../../kit/components/Badge";
import { Card } from "../../../../kit/components/Card";
import { CopyButton } from "../../../../kit/components/CopyButton";
import { Dialog } from "../../../../kit/components/Dialog";
import { EmptyState } from "../../../../kit/components/EmptyState";
import { PageHeader } from "../../../../kit/components/PageHeader";
import {
  DocsClientContext,
  useDocsFetch,
  useDocsUiConfig,
} from "../../../context";
import { Link } from "../../../router";
import { useParams, useQueryParam } from "../../../routing";
import { Prose } from "../schema/Prose";
import { refName } from "../schema/resolve";
import { SchemaTree } from "../schema/SchemaTree";
import {
  componentSchemaNames,
  filterGroups,
  groupBySection,
  keyedSections,
  groupByTag,
  listOperations,
  readInfo,
  resolveServerUrl,
} from "./model";
import { OperationView } from "./OperationView";
import { Sidebar } from "./Sidebar";
import { useText } from "../../../../kit/i18n/context";
import { defineMessages } from "../../../../kit/i18n/define";

/** The HTTP reference page's words: its header, servers, schemas and missing operation. */
const HTTP_TEXT = defineMessages("docs.http.page", {
  /** A server the document lists; the tag wraps its URL. */
  server: "Server <code>{url}</code>",
  /** A server the document lists, with its description in brackets; the tag wraps its URL. */
  serverDescribed: "Server <code>{url}</code> ({description})",
  /** The copy button beside a server's resolved URL. */
  copyServer: "Copy the server URL",
  /** The label before the URL requests are sent to. */
  requestBase: "Requests are sent to",
  /** Below the servers. */
  relativePaths: "Paths below are relative to the server.",
  /** The heading of the card that lists the document's component schemas. */
  schemas: "Schemas",
  /** The accessible name of one component schema shown in the side panel. */
  schema: "Schema {name}",
  /** The badge with the document's OpenAPI version. */
  openapiVersion: "OpenAPI {version}",
  /** The badge with the API's own version. */
  apiVersion: "v{version}",
  /** Below the page title: what kind of reference this is. */
  kind: "HTTP API",
  /** The heading when the address names an operation the document lacks. */
  noOperationTitle: "No such operation",
  /** The description below that heading. */
  noOperationBody: 'This document has no operation "{id}".',
  /** The link back to the list of operations. */
  allOperations: "All operations",
});

/** Wraps a message's `<code>` tag. */
const code = (node: ReactNode) => <code>{node}</code>;

/** The app path of an operation, keeping a search; `base` is the docs section's path within the host app ("" for a standalone viewer). */
function operationHref(operationId: string, query: string, base = ""): string {
  const search = query ? `?q=${encodeURIComponent(query)}` : "";
  return `${base}/http/${encodeURIComponent(operationId)}${search}`;
}

/** The document's description and servers (its title, format and version are the page header's). */
function InfoHeader({
  info,
  serverBase,
}: {
  /** The header. */
  info: DocInfo;
  /** The resolved URL requests are sent to. */
  serverBase: string;
}) {
  const t = useText(HTTP_TEXT);
  const config = useDocsUiConfig();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <Card className="http-info">
      {info.description && (
        <div className="http-description">
          <Prose text={info.description} />
        </div>
      )}
      <dl
        className="http-servers"
        data-testid="http-servers"
      >
        {info.servers.map((server) => {
          const resolved = resolveServerUrl(
            server.url,
            config.documentUrl,
            origin,
          );
          return (
            <div key={server.url}>
              <dt>
                {server.description
                  ? t.rich("serverDescribed", {
                      url: server.url,
                      description: server.description,
                      code,
                    })
                  : t.rich("server", { url: server.url, code })}
              </dt>
              <dd>
                <code data-testid="http-server-url">{resolved}</code>
                <CopyButton
                  text={resolved}
                  ariaLabel={t("copyServer")}
                />
              </dd>
            </div>
          );
        })}
        <div>
          <dt>{t("requestBase")}</dt>
          <dd>
            <code data-testid="http-request-base">{serverBase}</code>
          </dd>
        </div>
      </dl>
      <p className="http-muted">{t("relativePaths")}</p>
    </Card>
  );
}

/** One tag's description and its operations' links, on the landing view. */
function OverviewTag({
  group,
  query,
  pathBase,
}: {
  /** The tag and its operations. */
  group: DocTagGroup;
  /** The search, kept on links. */
  query: string;
  /** The docs section's path within the host app. */
  pathBase: string;
}) {
  return (
    <>
      {group.description && <p className="http-muted">{group.description}</p>}
      <ul className="http-overview-ops">
        {group.operations.map((operation) => (
          <li key={operation.id}>
            <Link to={operationHref(operation.id, query, pathBase)}>
              <code>{operation.method}</code> {operation.path}
            </Link>
            {operation.summary && (
              <span className="http-muted">{` ${operation.summary}`}</span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/** The landing view: tags (in their sections, when the document has them) with their operations, and the component schemas. */
function Overview({
  doc,
  groups,
  sections,
  query,
  onRef,
  pathBase,
}: {
  /** The document. */
  doc: SpecDocument;
  /** Every tag group (unfiltered). */
  groups: readonly DocTagGroup[];
  /** The document's sections over them (`x-tagGroups`), when it declares any: one card each, its tags inside. */
  sections: readonly DocSection[] | undefined;
  /** The search, kept on links. */
  query: string;
  /** Opens a component schema. */
  onRef: (ref: string, name: string) => void;
  /** The docs section's path within the host app. */
  pathBase: string;
}) {
  const t = useText(HTTP_TEXT);
  const names = componentSchemaNames(doc);
  return (
    <div className="http-overview">
      {sections === undefined
        ? groups.map((group) => (
            <Card
              key={group.name}
              title={group.name}
            >
              <OverviewTag
                group={group}
                query={query}
                pathBase={pathBase}
              />
            </Card>
          ))
        : keyedSections(sections).map(({ key, section }) => (
            <Card
              key={key}
              title={section.name}
              className="http-overview-section"
            >
              {section.tags.map((group) => (
                <section
                  key={group.name}
                  className="http-overview-tag"
                  aria-label={group.name}
                >
                  <h3 className="http-overview-tag-name">{group.name}</h3>
                  <OverviewTag
                    group={group}
                    query={query}
                    pathBase={pathBase}
                  />
                </section>
              ))}
            </Card>
          ))}
      {names.length > 0 && (
        <Card title={t("schemas")}>
          <ul
            className="http-components"
            data-testid="http-components"
          >
            {names.map((name) => (
              <li
                key={name}
                id={`schema-${name}`}
              >
                <button
                  type="button"
                  className="schema-ref schema-ref-link"
                  onClick={() => onRef(`#/components/schemas/${name}`, name)}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** The side panel showing one component schema; a `$ref` inside it replaces it. */
function SchemaPanel({
  doc,
  refValue,
  onClose,
  onRef,
}: {
  /** The document. */
  doc: SpecDocument;
  /** The component shown, or `null` when closed. */
  refValue: string | null;
  /** Closes it. */
  onClose: () => void;
  /** Shows another component. */
  onRef: (ref: string, name: string) => void;
}) {
  const t = useText(HTTP_TEXT);
  return (
    <Dialog
      open={refValue !== null}
      onClose={onClose}
      title={refValue === null ? "" : refName(refValue)}
      description={refValue ?? undefined}
      size="lg"
      className="http-schema-panel"
    >
      {refValue !== null && (
        <SchemaTree
          key={refValue}
          schema={{ $ref: refValue }}
          root={doc}
          depth={2}
          onRef={onRef}
          label={t("schema", { name: refName(refValue) })}
        />
      )}
    </Dialog>
  );
}

/** Props of {@link HttpReference}. */
export interface HttpReferenceProps {
  /** The OpenAPI document. */
  doc: SpecDocument;
  /** The extension prefixes to read; defaults to the configured ones. */
  extensions?: readonly string[];
  /** The client the try-it panel sends with. Default: built on the document's resolved first server. */
  client?: DocsClient;
  /** Answers "does the caller hold this permission" (the have/lack badge and the try-it gate). */
  probe?: PermissionProbe;
  /** Whether the API is read-only. Defaults to `false`. */
  readOnly?: boolean;
  /** After a successful mutation (the host refreshes what it shows). */
  onChanged?: () => void;
  /** The docs section's path within the host app ("" for a standalone viewer). */
  pathBase?: string;
}

/** The loaded reference: sidebar, info or operation, and the schema panel. */
export function HttpReference({
  doc,
  extensions,
  client: clientOverride,
  probe,
  readOnly = false,
  onChanged,
  pathBase = "",
}: HttpReferenceProps) {
  const t = useText(HTTP_TEXT);
  const config = useDocsUiConfig();
  const prefixes = extensions ?? config.extensions;
  const { operationId } = useParams<{ operationId?: string }>();
  const [query, setQuery] = useQueryParam("q");
  const [panel, setPanel] = useState<string | null>(null);
  const info = useMemo(() => readInfo(doc), [doc]);
  const operations = useMemo(
    () => listOperations(doc, { extensions: prefixes }),
    [doc, prefixes],
  );
  const groups = useMemo(() => groupByTag(doc, operations), [doc, operations]);
  const visible = useMemo(() => filterGroups(groups, query), [groups, query]);
  // `undefined` without `x-tagGroups`: the sidebar is then one level, as before.
  const sections = useMemo(() => groupBySection(doc, groups), [doc, groups]);
  const visibleSections = useMemo(
    () => groupBySection(doc, visible),
    [doc, visible],
  );
  const selected =
    operationId === undefined
      ? undefined
      : operations.find((operation) => operation.id === operationId);
  const openRef = (ref: string) => setPanel(ref);

  // The try-it panel and the snippets send to the document's first server,
  // resolved against the origin the document was fetched from.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const serverBase = resolveServerUrl(
    info.servers[0]?.url ?? "/",
    config.documentUrl,
    origin,
  );
  const fetcher = useDocsFetch();
  const client = useMemo(
    () =>
      clientOverride ??
      createDocsClient({
        base: serverBase,
        csrfHeader: config.csrfHeader,
        fetch: fetcher,
      }),
    [clientOverride, serverBase, config.csrfHeader, fetcher],
  );

  return (
    <div
      className="screen http-docs"
      data-testid="http-docs"
    >
      <PageHeader
        title={info.title}
        badges={
          <>
            <Badge tone="accent">
              {t("openapiVersion", { version: info.openapi })}
            </Badge>
            {info.version && (
              <Badge tone="neutral">
                {t("apiVersion", { version: info.version })}
              </Badge>
            )}
          </>
        }
        description={t("kind")}
      />
      <div className="http-docs-layout">
        <Sidebar
          groups={visible}
          sections={visibleSections}
          query={query}
          onQuery={(next) => setQuery(next)}
          hrefOf={(id) => operationHref(id, query, pathBase)}
        />
        <div className="http-docs-main">
          {operationId === undefined ? (
            <>
              <InfoHeader
                info={info}
                serverBase={serverBase}
              />
              <Overview
                doc={doc}
                groups={groups}
                sections={sections}
                query={query}
                onRef={openRef}
                pathBase={pathBase}
              />
            </>
          ) : selected ? (
            <DocsClientContext value={client}>
              <OperationView
                key={selected.id}
                operation={selected}
                root={doc}
                onRef={openRef}
                probe={probe}
                readOnly={readOnly}
                onChanged={onChanged}
              />
            </DocsClientContext>
          ) : (
            <EmptyState
              title={t("noOperationTitle")}
              description={t("noOperationBody", { id: operationId })}
              action={<Link to={`${pathBase}/http`}>{t("allOperations")}</Link>}
            />
          )}
        </div>
      </div>
      <SchemaPanel
        doc={doc}
        refValue={panel}
        onClose={() => setPanel(null)}
        onRef={openRef}
      />
    </div>
  );
}
