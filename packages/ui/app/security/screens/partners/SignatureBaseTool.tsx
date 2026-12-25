/**
 * `/partners/signature-base`: a tool for a partner's integration. Paste a
 * signed call's method, public URL and headers, and see the signature
 * base the gateway builds from it (the exact text its signature covers)
 * and the components it covers, or why the call makes none. It checks no
 * signature and stores nothing (`POST /partners/signature-base`).
 */
import type { Routes } from "../../api/routes.gen";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { CopyButton } from "../../../kit/components/CopyButton";
import { Field } from "../../../kit/components/Field";
import { TextInput } from "../../../kit/components/inputs";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ProblemBanner } from "../../../kit/components/ProblemBanner";
import { useText } from "../../../kit/i18n/context";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import {
  headersOf,
  HEADERS_EXAMPLE,
  isHttpUrl,
  isMethod,
  METHOD_EXAMPLE,
  URL_EXAMPLE,
} from "./partnerModel";
import { PARTNERS_LIST_TEXT, PARTNERS_TOOL_TEXT } from "./text";

/** Props of {@link SignatureBaseTool}. */
export interface SignatureBaseToolProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** The tool's answer. */
type Result = Routes["POST /partners/signature-base"]["responses"][200];

/** See the module's description. */
export function SignatureBaseTool({ scope }: SignatureBaseToolProps) {
  const { client } = useSecurityClient();
  const t = useText(PARTNERS_TOOL_TEXT);
  const list = useText(PARTNERS_LIST_TEXT);
  const [method, setMethod] = useState(METHOD_EXAMPLE);
  const [url, setUrl] = useState("");
  const [headers, setHeaders] = useState("");
  const [label, setLabel] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const parsed = headersOf(headers);
  const problems = {
    method: isMethod(method.trim()) ? undefined : t("methodInvalid"),
    url: isHttpUrl(url.trim()) ? undefined : t("urlInvalid"),
    headers: parsed.ok
      ? undefined
      : parsed.problem.key === "headersInvalid"
        ? t("headersInvalid", { line: parsed.problem.line })
        : t(parsed.problem.key),
    label: label.trim().length > 64 ? t("labelInvalid") : undefined,
  };
  const shown = (field: keyof typeof problems) =>
    tried ? problems[field] : undefined;
  const submit = async () => {
    setTried(true);
    if (Object.values(problems).some((problem) => problem !== undefined)) {
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      setResult(
        await dataOf(
          client.post("/partners/signature-base", {
            body: {
              method: method.trim().toUpperCase(),
              url: url.trim(),
              headers: parsed.ok ? parsed.headers : {},
              ...(label.trim() === "" ? {} : { label: label.trim() }),
            },
          }),
        ),
      );
    } catch (error) {
      setResult(null);
      setFailure(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="screen"
      data-testid="partner-tool"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="partners"
            to={`/partners?scope=${encodeURIComponent(scope)}`}
          >
            {list("title")}
          </Link>,
        ]}
        title={t("title")}
        description={t("description")}
      />
      <form
        noValidate
        className="partner-form"
        aria-label={t("formLabel")}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Card>
          <div className="form-grid">
            <Field
              label={t("method")}
              required
              error={shown("method")}
            >
              <TextInput
                placeholder={METHOD_EXAMPLE}
                autoComplete="off"
                spellCheck={false}
                maxLength={20}
                value={method}
                data-testid="partner-tool-method"
                onChange={setMethod}
              />
            </Field>
            <Field
              label={t("url")}
              required
              hint={t("urlHint")}
              error={shown("url")}
            >
              <TextInput
                type="url"
                inputMode="url"
                placeholder={URL_EXAMPLE}
                autoComplete="off"
                maxLength={8_000}
                value={url}
                data-testid="partner-tool-url"
                onChange={setUrl}
              />
            </Field>
            <div className="form-grid-wide">
              <Field
                label={t("headers")}
                required
                hint={t("headersHint")}
                error={shown("headers")}
              >
                {(control) => (
                  <textarea
                    {...control}
                    className="input"
                    rows={5}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={HEADERS_EXAMPLE}
                    value={headers}
                    data-testid="partner-tool-headers"
                    onChange={(event) => setHeaders(event.target.value)}
                  />
                )}
              </Field>
            </div>
            <Field
              label={t("label")}
              hint={t("labelHint")}
              error={shown("label")}
            >
              <TextInput
                placeholder={t("labelPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                maxLength={64}
                value={label}
                data-testid="partner-tool-label"
                onChange={setLabel}
              />
            </Field>
            <div className="form-grid-wide action-bar-actions">
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={busy}
                data-testid="partner-tool-submit"
              >
                {busy ? t("building") : t("submit")}
              </Button>
            </div>
          </div>
        </Card>
        {failure !== null ? (
          <ProblemBanner
            error={failure}
            isApiError={isApiError}
          />
        ) : null}
        <Card
          title={t("result")}
          {...(result?.base === undefined
            ? {}
            : {
                actions: <CopyButton text={result.base} />,
              })}
        >
          <div aria-live="polite">
            {result === null ? (
              <p className="partner-note">{t("idle")}</p>
            ) : result.ok && result.base !== undefined ? (
              <>
                <pre
                  className="partner-base"
                  data-testid="partner-tool-base"
                >
                  {result.base}
                </pre>
                {(result.components ?? []).length === 0 ? null : (
                  <p className="partner-note">
                    {t("covered")}:{" "}
                    <code>{(result.components ?? []).join(" ")}</code>
                  </p>
                )}
              </>
            ) : (
              <div
                role="alert"
                data-testid="partner-tool-error"
              >
                <p>
                  <strong>{t("failedTitle")}</strong>
                </p>
                <p>{result.error}</p>
              </div>
            )}
          </div>
        </Card>
      </form>
    </div>
  );
}
