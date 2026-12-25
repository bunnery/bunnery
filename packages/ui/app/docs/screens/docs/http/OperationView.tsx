import type { ReactNode } from "react";
import type { PermissionProbe } from "../permissions";
import type { SchemaRoot } from "../schema/resolve";
import type { Text } from "../../../../kit/i18n/context";
import type { DocOperation, DocParameter, DocResponse } from "./model";
import { Badge } from "../../../../kit/components/Badge";
import { CopyButton } from "../../../../kit/components/CopyButton";
import { useDocsUiConfig } from "../../../context";
import { useText } from "../../../../kit/i18n/context";
import { defineMessages } from "../../../../kit/i18n/define";
import { Prose } from "../schema/Prose";
import { SchemaTree } from "../schema/SchemaTree";
import { methodTone } from "./model";
import { TryItPanel } from "./TryItPanel";

/** One operation's words: its parameters, body, responses and access markers. */
const OPERATION_TEXT = defineMessages("docs.http.operation", {
  /** The heading over an operation's parameters. */
  parameters: "Parameters",
  /** Beside a parameter or field that must be given. */
  required: "required",
  /** Beside a parameter that may be left out. */
  optional: "optional",
  /** The badge on a deprecated parameter or operation. */
  deprecated: "deprecated",
  /** How an array query parameter is sent when its key repeats; the example is literal. */
  repeatKey: "Repeat the key for each value (state=a&state=b).",
  /** The accessible name of a parameter's schema. */
  parameterSchema: "Schema of {name}",
  /** The heading over the request body. */
  requestBody: "Request body",
  /** After the request body's heading, when it must be sent. */
  bodyRequired: "(required)",
  /** After the request body's heading, when it may be left out. */
  bodyOptional: "(optional)",
  /** The accessible name of the request body's schema for one media type. */
  bodySchema: "Request body schema ({type})",
  /** The accessible name of the list of problem codes a response status can carry. */
  problemCodes: "Problem codes for {status}",
  /** The accessible name of one response's schema for one media type. */
  responseSchema: "Response {status} schema ({type})",
  /** The label before the operation's id; the OpenAPI field name, usually kept as it is. */
  operationId: "operationId",
  /** The copy button beside the operation's id. */
  copyId: "Copy the operation id",
  /** The accessible name of the group of access markers. */
  access: "Access",
  /** The tooltip on the permission an operation needs, when the caller's permissions are not known. */
  needsHint: "The permission the API's authorize hook is asked about.",
  /** The permission an operation needs; the tag wraps the permission's name. */
  needs: "Needs <code>{action}</code>",
  /** The tooltip on the permission badge, when the caller's permissions are known. */
  heldHint:
    "From the caller's permissions. authorize may still decide per target.",
  /** The caller holds the permission; the tag wraps its name. */
  have: "You have <code>{action}</code>",
  /** The caller lacks the permission; the tag wraps its name. */
  lack: "You lack <code>{action}</code>",
  /** The tooltip on the mutation badge. */
  mutationHint:
    "Changes state: CSRF checks apply, and a read-only API refuses it.",
  /** The tooltip on the read badge. */
  readHint: "Reads only.",
  /** The badge on an operation that changes state. */
  mutation: "Mutation",
  /** The badge on an operation that only reads. */
  read: "Read",
  /** The badge on a mutation of a read-only API. */
  readOnly: "Refused: the API is read-only",
  /** Before the storage-driver methods an operation needs. */
  requires: "Needs driver support:",
  /** The CSRF header every mutation carries; the tag wraps the header's name. */
  csrfHeader:
    "Every mutation must carry the <code>{header}</code> header, with any non-empty value.",
  /** After that sentence, when this UI sends the header. */
  csrfSent: "The app sends it.",
  /** After that sentence, when this UI does not send it. */
  csrfNotSent: "This UI is not configured to send it.",
  /** The JSON-only rule for mutations; the tag wraps the header line, kept as it is. */
  csrfJson:
    "Send <code>Content-Type: application/json</code>, even with no body; any other media type is refused with 415.",
  /** The cross-site rule, when the API needs no header; the header names are kept as they are. */
  csrfOrigin: "Cross-site requests are refused (Origin / Sec-Fetch-Site).",
  /** The heading over an operation's responses. */
  responses: "Responses",
});

/** Wraps a message's `<code>` tag. */
const code = (node: ReactNode) => <code>{node}</code>;

/** Props of {@link OperationView}. */
export interface OperationViewProps {
  /** The operation shown. */
  operation: DocOperation;
  /** The document. */
  root: SchemaRoot;
  /** Opens a component schema (`#/components/schemas/X`) in the side panel. */
  onRef: (ref: string, name: string) => void;
  /** Answers "does the caller hold this permission" (the have/lack badge). Absent: the permission renders plainly. */
  probe?: PermissionProbe;
  /** Whether the API is read-only (a mutation's panel and marker say so). Defaults to `false`. */
  readOnly?: boolean;
  /** After a successful mutation (the host refreshes what it shows). */
  onChanged?: () => void;
}

/** A method badge. */
export function MethodBadge({
  method,
}: {
  /** Upper-case method. */ method: string;
}) {
  return (
    <Badge
      tone={methodTone(method)}
      className="http-method"
    >
      {method}
    </Badge>
  );
}

/** How an array query parameter is sent, from `style`/`explode`. */
function styleNote(
  parameter: DocParameter,
  t: Text<typeof OPERATION_TEXT.messages>,
): string | undefined {
  if (parameter.in !== "query" || parameter.style === undefined) {
    return undefined;
  }
  if (parameter.style === "form" && parameter.explode !== false) {
    return t("repeatKey");
  }
  return `style: ${parameter.style}${parameter.explode === undefined ? "" : `, explode: ${String(parameter.explode)}`}`;
}

/** The parameters, grouped by where they go. */
function Parameters({ operation, root, onRef }: OperationViewProps) {
  const t = useText(OPERATION_TEXT);
  if (operation.parameters.length === 0) {
    return null;
  }
  return (
    <section
      className="http-section"
      aria-labelledby={`params-${operation.id}`}
    >
      <h3 id={`params-${operation.id}`}>{t("parameters")}</h3>
      <ul
        className="http-params"
        data-testid="op-parameters"
      >
        {operation.parameters.map((parameter) => {
          const note = styleNote(parameter, t);
          return (
            <li
              key={`${parameter.in}:${parameter.name}`}
              className="http-param"
              data-param={parameter.name}
            >
              <div className="http-param-head">
                <code className="http-param-name">{parameter.name}</code>
                <Badge tone="neutral">{parameter.in}</Badge>
                {parameter.required ? (
                  <span className="schema-required">{t("required")}</span>
                ) : (
                  <span className="http-muted">{t("optional")}</span>
                )}
                {parameter.deprecated && (
                  <Badge tone="warning">{t("deprecated")}</Badge>
                )}
              </div>
              {parameter.description && (
                <div className="http-param-description">
                  <Prose text={parameter.description} />
                </div>
              )}
              {note && <p className="http-muted http-param-style">{note}</p>}
              <SchemaTree
                schema={parameter.schema}
                root={root}
                depth={0}
                onRef={onRef}
                label={t("parameterSchema", { name: parameter.name })}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The request body. */
function RequestBody({ operation, root, onRef }: OperationViewProps) {
  const t = useText(OPERATION_TEXT);
  const body = operation.requestBody;
  if (!body) {
    return null;
  }
  return (
    <section
      className="http-section"
      aria-labelledby={`body-${operation.id}`}
      data-testid="op-body"
    >
      <h3 id={`body-${operation.id}`}>
        {t("requestBody")}{" "}
        <span className="http-muted">
          {body.required ? t("bodyRequired") : t("bodyOptional")}
        </span>
      </h3>
      {body.description && <Prose text={body.description} />}
      {body.content.map((media) => (
        <div
          key={media.contentType}
          className="http-media"
        >
          <code className="http-media-type">{media.contentType}</code>
          {media.schema !== undefined && (
            <SchemaTree
              schema={media.schema}
              root={root}
              depth={2}
              onRef={onRef}
              label={t("bodySchema", { type: media.contentType })}
            />
          )}
        </div>
      ))}
    </section>
  );
}

/** A status badge's tone. */
function statusTone(
  status: string,
): "success" | "warning" | "danger" | "neutral" {
  if (status.startsWith("2")) {
    return "success";
  }
  if (status.startsWith("4")) {
    return "warning";
  }
  if (status.startsWith("5")) {
    return "danger";
  }
  return "neutral";
}

/** One response. */
function ResponseItem({
  response,
  root,
  onRef,
}: {
  /** The response. */
  response: DocResponse;
  /** The document. */
  root: SchemaRoot;
  /** Opens a component. */
  onRef: OperationViewProps["onRef"];
}) {
  const t = useText(OPERATION_TEXT);
  const success = response.status.startsWith("2");
  return (
    <li
      className="http-response"
      data-status={response.status}
    >
      <div className="http-response-head">
        <Badge tone={statusTone(response.status)}>{response.status}</Badge>
        <span>{response.description}</span>
      </div>
      {response.codes.length > 0 && (
        <ul
          className="http-codes"
          aria-label={t("problemCodes", { status: response.status })}
        >
          {response.codes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ul>
      )}
      {response.content.map((media) => (
        <div
          key={media.contentType}
          className="http-media"
        >
          <code className="http-media-type">{media.contentType}</code>
          {media.schema !== undefined && (
            <SchemaTree
              schema={media.schema}
              root={root}
              depth={success ? 1 : 0}
              onRef={onRef}
              label={t("responseSchema", {
                status: response.status,
                type: media.contentType,
              })}
            />
          )}
        </div>
      ))}
    </li>
  );
}

/**
 * One operation: method and path, summary and description, the permission
 * it needs, whether it is a mutation, its CSRF rules and driver requirements,
 * its parameters, body and responses (schemas as trees), and its try-it panel.
 */
export function OperationView({
  operation,
  root,
  onRef,
  probe,
  readOnly = false,
  onChanged,
}: OperationViewProps) {
  const t = useText(OPERATION_TEXT);
  const config = useDocsUiConfig();
  const held =
    operation.action === undefined || probe === undefined
      ? undefined
      : probe(operation.action);
  const csrf = operation.csrf;
  return (
    <article
      className="http-operation"
      aria-labelledby={`op-${operation.id}`}
      data-testid="http-operation"
    >
      <header className="http-operation-head">
        <div className="http-operation-line">
          <MethodBadge method={operation.method} />
          <code
            className="http-operation-path"
            data-testid="op-path"
          >
            {operation.path}
          </code>
          {operation.deprecated && (
            <Badge tone="warning">{t("deprecated")}</Badge>
          )}
        </div>
        <h2
          id={`op-${operation.id}`}
          className="http-operation-title"
        >
          {operation.summary ?? operation.id}
        </h2>
        <p className="http-operation-id">
          <span className="http-muted">{t("operationId")}</span>{" "}
          <code>{operation.id}</code>
          <CopyButton
            text={operation.id}
            ariaLabel={t("copyId")}
          />
        </p>
      </header>

      <div
        className="http-markers"
        aria-label={t("access")}
        role="group"
      >
        {operation.action !== undefined &&
          (probe === undefined ? (
            <Badge
              tone="neutral"
              title={t("needsHint")}
            >
              <span data-testid="op-permission">
                {t.rich("needs", { action: operation.action, code })}
              </span>
            </Badge>
          ) : (
            <Badge
              tone={held ? "success" : "danger"}
              title={t("heldHint")}
            >
              <span
                data-testid="op-permission"
                data-allowed={String(held ?? false)}
              >
                {t.rich(held ? "have" : "lack", {
                  action: operation.action,
                  code,
                })}
              </span>
            </Badge>
          ))}
        <Badge
          tone={operation.mutation ? "warning" : "neutral"}
          title={operation.mutation ? t("mutationHint") : t("readHint")}
        >
          <span data-testid="op-mutation">
            {operation.mutation ? t("mutation") : t("read")}
          </span>
        </Badge>
        {/* Only for a stale or foreign document: a read-only API documents no mutation (see tryItGate). */}
        {operation.mutation && readOnly && (
          <Badge tone="danger">{t("readOnly")}</Badge>
        )}
        {operation.requires.length > 0 && (
          <span
            className="http-requires"
            data-testid="op-requires"
          >
            <span className="http-muted">{t("requires")}</span>{" "}
            {operation.requires.map((method) => (
              <code key={method}>{method}</code>
            ))}
          </span>
        )}
      </div>

      {csrf && (
        <div
          className="http-csrf"
          role="note"
          data-testid="op-csrf"
        >
          {csrf.header !== null && (
            <p>
              {t.rich("csrfHeader", { header: csrf.header, code })}{" "}
              {config.csrfHeader === csrf.header
                ? t("csrfSent")
                : t("csrfNotSent")}
            </p>
          )}
          {csrf.requireJson && <p>{t.rich("csrfJson", { code })}</p>}
          {csrf.header === null && !csrf.requireJson && (
            <p>{t("csrfOrigin")}</p>
          )}
        </div>
      )}

      {operation.description && (
        <div className="http-description">
          <Prose text={operation.description} />
        </div>
      )}

      <Parameters
        operation={operation}
        root={root}
        onRef={onRef}
      />
      <RequestBody
        operation={operation}
        root={root}
        onRef={onRef}
      />

      <section
        className="http-section"
        aria-labelledby={`responses-${operation.id}`}
      >
        <h3 id={`responses-${operation.id}`}>{t("responses")}</h3>
        <ul
          className="http-responses"
          data-testid="op-responses"
        >
          {operation.responses.map((response) => (
            <ResponseItem
              key={response.status}
              response={response}
              root={root}
              onRef={onRef}
            />
          ))}
        </ul>
      </section>

      <TryItPanel
        key={operation.id}
        operation={operation}
        root={root}
        readOnly={readOnly}
        probe={probe}
        onChanged={onChanged}
      />
    </article>
  );
}
