import type { JsonValue } from "@bunnery/contract";
import type { RawResponse } from "../../../api/client";
import type { JsonEditorState } from "../../../../kit/components/jsonParse";
import type { PermissionProbe } from "../permissions";
import type { SchemaObject, SchemaRoot } from "../schema/resolve";
import type { DocOperation, DocParameter } from "./model";
import type { Text } from "../../../../kit/i18n/context";
import type { FieldValue, InputKind, TryItRequest, TryItValues } from "./tryIt";
import { readError } from "@bunnery/contract";
import { useMemo, useState } from "react";
import { isSchemaObject } from "../schema/resolve";
import { isApiError } from "../../../api/errors";
import { Badge } from "../../../../kit/components/Badge";
import { Button } from "../../../../kit/components/Button";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { CopyButton } from "../../../../kit/components/CopyButton";
import { Field } from "../../../../kit/components/Field";
import { Checkbox, Select, TextInput } from "../../../../kit/components/inputs";
import { JsonEditor } from "../../../../kit/components/JsonEditor";
import { jsonEditorState } from "../../../../kit/components/jsonParse";
import { JsonView } from "../../../../kit/components/JsonView";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { Tabs } from "../../../../kit/components/Tabs";
import { useDocsClient, useDocsUiConfig } from "../../../context";
import { useText } from "../../../../kit/i18n/context";
import {
  bodySchema,
  buildRequest,
  curlSnippet,
  documentedNote,
  fetchSnippet,
  formParameters,
  initialBodyText,
  inputKind,
  isDestructive,
  paramKey,
  tryItGate,
} from "./tryIt";
import { TRY_IT_TEXT } from "./text";

/** The try-it panel's text function. */
type TryItText = Text<typeof TRY_IT_TEXT.messages>;

/** What one send produced. */
type TryItResult =
  | {
      /** A response arrived, whatever its status. */
      ok: true;
      /** The response: real status, visible headers, body and timing. */
      response: RawResponse;
    }
  | {
      /** No response: a network failure (an `ApiError` of kind `network`) or anything else thrown. */
      ok: false;
      /** What was thrown. */
      error: Error;
      /** Milliseconds from send to failure. */
      ms: number;
    };

/** Props of {@link TryItPanel}. */
export interface TryItPanelProps {
  /** The operation to send. */
  operation: DocOperation;
  /** The document, for `$ref`s in parameter and body schemas. */
  root: SchemaRoot;
  /** Whether the API is read-only (the panel is off for mutations). Defaults to `false`. */
  readOnly?: boolean;
  /** Answers "does the caller hold this permission" (the panel is off when it is lacked). Absent: every operation may be tried. */
  probe?: PermissionProbe;
  /** After a successful mutation (the host refreshes what it shows). */
  onChanged?: () => void;
}

/** Hints per input kind. */
function kindHint(
  kind: InputKind,
  parameter: DocParameter,
  t: TryItText,
): string | undefined {
  switch (kind.kind) {
    case "list":
      return t("hintList");
    case "enum-list":
      return t("hintEnumList");
    case "number": {
      const hint = t("hintNumber", { integer: kind.integer ? "yes" : "no" });
      const min = kind.min === undefined ? undefined : String(kind.min);
      const max = kind.max === undefined ? undefined : String(kind.max);
      if (min !== undefined && max !== undefined) {
        return t("hintRange", { hint, min, max });
      }
      if (min !== undefined) return t("hintMin", { hint, min });
      if (max !== undefined) return t("hintMax", { hint, max });
      return hint;
    }
    default:
      return parameter.in === "path" ? t("hintPath") : undefined;
  }
}

/**
 * A parameter's example, for its placeholder: its schema's `example`, first
 * `examples` entry or `default`, else one of its kind (`e.g. a, b, c` for a
 * list, `e.g. 10` for a number), else one naming it.
 */
function exampleOf(
  parameter: DocParameter,
  kind: InputKind,
  t: TryItText,
): string {
  const schema: SchemaObject = isSchemaObject(parameter.schema)
    ? parameter.schema
    : {};
  const { examples } = schema;
  const given = [
    schema.example,
    Array.isArray(examples) ? examples[0] : undefined,
    schema.default,
  ].find((value) => typeof value === "string" || typeof value === "number");
  if (given !== undefined) return t("example", { value: String(given) });
  if (kind.kind === "list") return t("exampleList");
  if (kind.kind === "number") return t("exampleNumber");
  return t("exampleNamed", { name: parameter.name });
}

/** One parameter's control. */
function ParameterInput({
  parameter,
  kind,
  value,
  onChange,
  disabled,
}: {
  /** The parameter. */
  parameter: DocParameter;
  /** Its input kind. */
  kind: InputKind;
  /** Its value. */
  value: FieldValue | undefined;
  /** Sets it. */
  onChange: (value: FieldValue) => void;
  /** Whether the panel is off. */
  disabled: boolean;
}) {
  const t = useText(TRY_IT_TEXT);
  const text = typeof value === "string" ? value : "";
  switch (kind.kind) {
    case "boolean":
    case "enum": {
      const options =
        kind.kind === "boolean" ? ["true", "false"] : kind.options;
      return (
        <Select<string>
          placeholder={t("chooseValue")}
          value={text}
          disabled={disabled}
          options={[
            {
              value: "",
              label: parameter.required ? t("choose") : t("notSent"),
            },
            ...options.map((option) => ({ value: option })),
          ]}
          onChange={onChange}
        />
      );
    }
    case "enum-list": {
      const picked =
        value === undefined || typeof value === "string" ? [] : value;
      return (
        <div
          className="http-tryit-checks"
          role="group"
          aria-label={parameter.name}
        >
          {kind.options.map((option) => (
            <Checkbox
              key={option}
              label={option}
              disabled={disabled}
              checked={picked.includes(option)}
              onChange={(checked) =>
                onChange(
                  checked
                    ? [...picked, option]
                    : picked.filter((item) => item !== option),
                )
              }
            />
          ))}
        </div>
      );
    }
    default:
      return (
        <TextInput
          value={text}
          disabled={disabled}
          inputMode={kind.kind === "number" ? "decimal" : undefined}
          placeholder={exampleOf(parameter, kind, t)}
          onChange={(next) => onChange(next)}
        />
      );
  }
}

/** The response headers the browser let the page see. */
function HeadersView({
  headers,
}: {
  /** Lower-cased names to values, in order. */
  headers: Record<string, string>;
}) {
  const t = useText(TRY_IT_TEXT);
  const entries = Object.entries(headers);
  return (
    <details
      className="http-tryit-headers"
      data-testid="tryit-headers"
    >
      <summary>{t("headers", { count: entries.length })}</summary>
      {entries.length === 0 ? (
        <p className="http-muted">{t("noHeaders")}</p>
      ) : (
        <dl>
          {entries.map(([name, value]) => (
            <div
              key={name}
              data-header={name}
            >
              <dt>
                <code>{name}</code>
              </dt>
              <dd>
                <code>{value}</code>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </details>
  );
}

/** A response body: a JSON tree, text, or "No body." */
function BodyView({
  body,
  label,
}: {
  /** The parsed JSON, the text, or `undefined`. */
  body: JsonValue | undefined;
  /** The tree's accessible label. */
  label: string;
}) {
  const t = useText(TRY_IT_TEXT);
  if (body === undefined) {
    return <p className="http-muted">{t("noBody")}</p>;
  }
  if (typeof body === "string") {
    return (
      <pre
        className="http-tryit-text"
        aria-label={label}
      >
        <code>{body}</code>
      </pre>
    );
  }
  return (
    <JsonView
      value={body}
      label={label}
      expandDepth={2}
    />
  );
}

/** The real status, timing, headers and body of the last send. */
function ResultView({
  result,
  operation,
}: {
  /** The outcome. */
  result: TryItResult;
  /** The operation, for its documented statuses. */
  operation: DocOperation;
}) {
  const t = useText(TRY_IT_TEXT);
  const response = result.ok ? result.response : undefined;
  const error = result.ok ? result.response.error : result.error;
  const problem = isApiError(error) ? error : undefined;
  const note = response
    ? documentedNote(operation, response.status)
    : undefined;
  const ms = response ? response.durationMs : result.ok ? 0 : result.ms;
  return (
    <section
      className="http-tryit-result"
      aria-label={t("response")}
      data-testid="tryit-result"
    >
      <div className="http-tryit-status">
        <Badge tone={response?.ok ? "success" : "danger"}>
          <span data-testid="tryit-status">
            {response
              ? String(response.status)
              : problem?.status === 0
                ? t("noResponse")
                : t("error")}
          </span>
        </Badge>
        {response?.statusText && (
          <span className="http-muted">{response.statusText}</span>
        )}
        {problem && <code>{problem.code}</code>}
        <span
          className="http-tryit-timing"
          data-testid="tryit-timing"
        >
          {t("timing", { ms: Math.round(ms) })}
        </span>
      </div>
      {note && (
        <p
          className="http-muted"
          data-testid="tryit-documented"
        >
          {note}
        </p>
      )}
      {!response && error !== undefined && <ProblemBanner error={error} />}
      {response && (
        <>
          {!response.ok && error !== undefined && (
            <ProblemBanner error={error} />
          )}
          <HeadersView headers={response.headers} />
          <BodyView
            body={response.body}
            label={
              response.ok
                ? t("responseBody")
                : problem?.kind === "problem"
                  ? t("problemBody")
                  : t("responseBody")
            }
          />
        </>
      )}
    </section>
  );
}

/** Which snippet is showing. */
type SnippetTab = "curl" | "fetch";

/** The curl / fetch() snippets of the request the form would send. */
function Snippets({
  request,
}: {
  /** The request, when the form is complete. */ request:
    TryItRequest | undefined;
}) {
  const t = useText(TRY_IT_TEXT);
  const api = useDocsClient();
  const config = useDocsUiConfig();
  const [tab, setTab] = useState<SnippetTab>("curl");
  const context = {
    apiBase: api.base,
    origin: typeof window === "undefined" ? "" : window.location.origin,
    csrfHeader: config.csrfHeader,
  };
  const text = request
    ? tab === "curl"
      ? curlSnippet(request, context)
      : fetchSnippet(request, context)
    : undefined;
  return (
    <Tabs<SnippetTab>
      label={t("snippets")}
      value={tab}
      onChange={setTab}
      tabs={[
        { value: "curl", label: "curl" },
        { value: "fetch", label: "fetch()" },
      ]}
      className="http-snippets"
    >
      {text === undefined ? (
        <p className="http-muted">{t("snippetIncomplete")}</p>
      ) : (
        <div className="http-snippet">
          <CopyButton
            text={text}
            ariaLabel={tab === "curl" ? t("copyCurl") : t("copyFetch")}
          />
          <pre data-testid={`snippet-${tab}`}>
            <code>{text}</code>
          </pre>
        </div>
      )}
    </Tabs>
  );
}

/**
 * The "try it" panel of one operation: a form built from its path and query
 * parameters, a JSON editor for its body (prefilled with the schema's
 * required fields), sent to the document's resolved server with the
 * viewer's own client, so the CSRF header and `Content-Type` rules apply
 * exactly as the snippets promise. Mutations ask first; destructive ones
 * need the operation id typed.
 */
export function TryItPanel({
  operation,
  root,
  readOnly = false,
  probe,
  onChanged,
}: TryItPanelProps) {
  const t = useText(TRY_IT_TEXT);
  const api = useDocsClient();
  const config = useDocsUiConfig();
  const parameters = formParameters(operation);
  const schema = bodySchema(operation);
  const bodyOptional = operation.requestBody?.required !== true;

  const [values, setValues] = useState<TryItValues>({});
  const [body, setBody] = useState<JsonEditorState>(() =>
    jsonEditorState(initialBodyText(operation, root), {
      allowEmpty: bodyOptional,
    }),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<TryItRequest | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TryItResult | null>(null);

  // A standalone viewer knows neither the API's read-only setting nor the
  // caller's permissions (no `probe`); the API's answer stays final either way.
  const gate = tryItGate(operation, {
    readOnly,
    permitted:
      operation.action === undefined || probe === undefined
        ? true
        : probe(operation.action) === true,
  });
  const disabled = !gate.enabled || pending;

  const built = useMemo(
    () =>
      buildRequest(
        operation,
        root,
        values,
        schema === undefined ? undefined : body.value,
      ),
    [operation, root, values, schema, body.value],
  );

  async function send(request: TryItRequest): Promise<void> {
    setPending(true);
    const started = performance.now();
    try {
      const response = await api.requestRaw(request.method, request.path, {
        query: request.query,
        body: request.body,
        encrypted: operation.encrypted,
      });
      setResult({ ok: true, response });
      if (operation.mutation && response.ok) {
        // The host shows what this changed.
        onChanged?.();
      }
    } catch (error) {
      setResult({
        ok: false,
        error: readError(error),
        ms: performance.now() - started,
      });
    } finally {
      setPending(false);
    }
  }

  function submit() {
    if (!gate.enabled) {
      return;
    }
    if (schema !== undefined && !body.valid) {
      setErrors({
        body: body.error
          ? t("bodyLine", {
              line: body.error.line,
              message: body.error.message,
            })
          : t("bodyInvalid"),
      });
      return;
    }
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    if (operation.mutation) {
      setConfirming(built.request);
      return;
    }
    void send(built.request);
  }

  const destructive = isDestructive(operation);
  const csrfParameter = operation.parameters.find(
    (parameter) =>
      parameter.in === "header" && parameter.name === operation.csrf?.header,
  );

  return (
    <section
      className="http-tryit"
      aria-labelledby={`tryit-${operation.id}`}
      data-testid="tryit"
    >
      <h3 id={`tryit-${operation.id}`}>{t("title")}</h3>
      {!gate.enabled && (
        <p
          className="http-tryit-disabled"
          role="note"
          data-testid="tryit-disabled"
        >
          {gate.reason}
        </p>
      )}
      <form
        className="http-tryit-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {parameters.length === 0 && schema === undefined && (
          <p className="http-muted">{t("noParameters")}</p>
        )}
        {parameters.map((parameter) => {
          const key = paramKey(parameter);
          const kind = inputKind(parameter, root);
          return (
            <Field
              key={key}
              label={
                <>
                  <code>{parameter.name}</code>{" "}
                  <span className="http-muted">{parameter.in}</span>
                </>
              }
              required={parameter.required}
              hint={kindHint(kind, parameter, t)}
              error={errors[key]}
            >
              <ParameterInput
                parameter={parameter}
                kind={kind}
                value={values[key]}
                disabled={disabled}
                onChange={(next) =>
                  setValues((current) => ({ ...current, [key]: next }))
                }
              />
            </Field>
          );
        })}
        {csrfParameter && (
          <p
            className="http-muted"
            data-testid="tryit-csrf"
          >
            {config.csrfHeader === csrfParameter.name
              ? t("csrfAdded", { header: csrfParameter.name })
              : config.csrfHeader
                ? t("csrfOther", {
                    header: csrfParameter.name,
                    sent: config.csrfHeader,
                  })
                : t("csrfNone", { header: csrfParameter.name })}
          </p>
        )}
        {schema !== undefined && (
          <Field
            label={t("body")}
            required={!bodyOptional}
            hint={bodyOptional ? t("bodyOptionalHint") : t("bodyPrefilled")}
            error={errors.body}
          >
            <JsonEditor
              placeholder={t("bodyPlaceholder")}
              value={body.text}
              allowEmpty={bodyOptional}
              readOnly={disabled}
              rows={8}
              onChange={setBody}
            />
          </Field>
        )}
        <div className="http-tryit-actions">
          <Button
            type="submit"
            variant={
              operation.mutation
                ? destructive
                  ? "danger"
                  : "primary"
                : "primary"
            }
            disabled={disabled}
          >
            {pending ? t("sending") : t("send", { method: operation.method })}
          </Button>
          {result && (
            <Button
              variant="ghost"
              onClick={() => setResult(null)}
            >
              {t("clear")}
            </Button>
          )}
        </div>
      </form>
      <Snippets request={built.ok ? built.request : undefined} />
      {result && (
        <ResultView
          result={result}
          operation={operation}
        />
      )}
      <ConfirmDialog
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title={t("confirmTitle", {
          method: operation.method,
          path: confirming?.path ?? operation.path,
        })}
        description={
          destructive ? t("confirmDestructive") : t("confirmMutation")
        }
        variant={destructive ? "danger" : "default"}
        confirmLabel={t("send", { method: operation.method })}
        confirmText={destructive ? operation.id : undefined}
        onConfirm={async () => {
          if (confirming) {
            await send(confirming);
          }
        }}
      />
    </section>
  );
}
