/**
 * The policy editor's CAPTCHA tab, hand-built: the providers the services'
 * agents report (what each is, what its answers carry, whether its breaker
 * is open), the scope's own rules in order (the first that covers a request
 * applies) with **Edit**, **Remove** and the arrows to reorder them, the
 * rules inherited from the scopes above, and where the token is read. A
 * rule is edited in a dialog whose checks are the policy's own and, when
 * the agents report the providers, theirs. No secret is ever shown or
 * asked for: providers and their keys live in each service's code.
 */
import type { CaptchaRuleJson, CaptchaTokenForm } from "./model";
import type { CaptchaText } from "./say";
import { useState } from "react";
import { Badge } from "../../../../kit/components/Badge";
import { Button } from "../../../../kit/components/Button";
import { Card } from "../../../../kit/components/Card";
import { EmptyState } from "../../../../kit/components/EmptyState";
import { Field } from "../../../../kit/components/Field";
import { Checkbox, TextInput } from "../../../../kit/components/inputs";
import { Pager } from "../../../../kit/components/Pager";
import { Table } from "../../../../kit/components/Table";
import { useClientPage } from "../../../../kit/components/useClientPage";
import { useText } from "../../../../kit/i18n/context";
import { useReportedProviders } from "../../../captcha/useReported";
import { StateBadge } from "../../../captcha/StateBadge";
import { ErrorView } from "../../../components/ErrorView";
import { useGlobalCanFn } from "../../../meta/hooks";
import { scopeLabel } from "../../../scope/scope";
import { usePolicyEditor } from "../editorContext";
import type { JsonObject, PolicyJson } from "../paths";
import { isObject } from "../paths";
import {
  captchaRulesOf,
  durationText,
  inheritedCaptchaRules,
  moveCaptchaRule,
  plainText,
  providersOf,
  putCaptchaRule,
  tokenForm,
  tokenJson,
  tokenProblems,
  whenLine,
  withCaptcha,
} from "./model";
import { CaptchaRuleDialog } from "./CaptchaRuleDialog";
import { problemText } from "./say";
import { CAPTCHA_TEXT } from "./text";

/** Rules per page. */
const PAGE_SIZE = 10;

/** The save's issues on one rule: at the rule and at each of its fields. */
function ruleIssues(
  issuesAt: (path: readonly (string | number)[]) => readonly string[],
  index: number,
): string[] {
  const at = ["captcha", "rules", index];
  const paths: (readonly (string | number)[])[] = [
    at,
    ...[
      "id",
      "when",
      "profile",
      "provider",
      "action",
      "minScore",
      "onUnavailable",
      "escalate",
      "require",
      "riskAt",
      "remember",
      "mode",
      "locked",
    ].map((key) => [...at, key]),
    ...["afterFailures", "window", "by", "for"].map((key) => [
      ...at,
      "require",
      key,
    ]),
    [...at, "escalate", "below"],
    [...at, "escalate", "to"],
    [...at, "onUnavailable", "fallback"],
    ...[0, 1, 2, 3, 4].map((i) => [...at, "provider", i]),
  ];
  return paths.flatMap((path) => [...issuesAt(path)]);
}

/** What a rule covers, in words. */
function coversText(t: CaptchaText, rule: CaptchaRuleJson): string {
  const profile = typeof rule.profile === "string" ? rule.profile : undefined;
  const when = whenLine(rule);
  if (profile !== undefined && when !== undefined)
    return t("coversBoth", { profile, when });
  if (profile !== undefined) return t("coversProfile", { profile });
  return t("coversWhen", { when: when ?? "" });
}

/** When a rule asks, in words. */
function asksText(t: CaptchaText, rule: CaptchaRuleJson): string {
  const require = rule.require;
  if (isObject(require)) {
    const count =
      typeof require.afterFailures === "number" ? require.afterFailures : 0;
    return t("askAfterFailures", {
      count,
      window: durationText(require.window),
      duration: durationText(require.for),
    });
  }
  if (require === "onRisk")
    return t("askOnRisk", { riskAt: plainText(rule.riskAt) });
  if (require === "onChallenge") return t("askOnChallenge");
  return t("askAlways");
}

/** A rule's mode, as a badge. */
function ModeBadge({
  mode,
  t,
}: {
  mode: PolicyJson | undefined;
  t: CaptchaText;
}) {
  if (mode === "dryRun") return <Badge tone="warning">{t("modeDryRun")}</Badge>;
  if (mode === "off") return <Badge tone="neutral">{t("modeOff")}</Badge>;
  return <Badge tone="success">{t("modeEnforce")}</Badge>;
}

/** The providers the agents report. */
function ReportedList({
  reported,
  t,
}: {
  reported: ReturnType<typeof useReportedProviders>;
  t: CaptchaText;
}) {
  const { query, providers } = reported;
  if (query.isPending)
    return (
      <div
        className="captcha-providers"
        aria-busy="true"
        aria-label={t("providersLoading")}
        data-testid="captcha-providers-loading"
      >
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="skeleton captcha-provider-skeleton"
          />
        ))}
      </div>
    );
  if (query.isError)
    return (
      <ErrorView
        title={t("providersError")}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  if (providers === undefined || providers.length === 0)
    return (
      <p
        className="muted"
        data-testid="captcha-providers-none"
      >
        {t("providersNone")}
      </p>
    );
  return (
    <ul
      className="captcha-providers"
      data-testid="captcha-providers"
    >
      {providers.map((p) => (
        <li
          key={p.provider}
          className="captcha-provider"
          data-testid={`captcha-provider-${p.provider}`}
        >
          <code>{p.provider}</code>
          <span className="muted">{p.kind}</span>
          <span className="muted">
            {t("providerCarries", {
              score: String(p.score),
              action: String(p.action),
            })}
          </span>
          <StateBadge state={p.state} />
        </li>
      ))}
    </ul>
  );
}

/** The token settings. */
function TokenSettings({
  form,
  onChange,
  disabled,
  t,
}: {
  form: CaptchaTokenForm;
  onChange: (form: CaptchaTokenForm) => void;
  disabled: boolean;
  t: CaptchaText;
}) {
  const problems = tokenProblems(form);
  return (
    <Card title={t("tokenHeading")}>
      <p className="muted">{t("tokenHint")}</p>
      <div className="form-grid">
        <div className="captcha-token-field">
          <Field
            label={t("tokenHeader")}
            hint={t("tokenHeaderHint")}
            error={
              problems.header === undefined
                ? undefined
                : problemText(t, problems.header)
            }
          >
            <TextInput
              placeholder={t("phHeader")}
              data-testid="captcha-token-header"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled || form.headerOff}
              value={form.header}
              onChange={(header) => onChange({ ...form, header })}
            />
          </Field>
          <Checkbox
            label={t("tokenHeaderOff")}
            data-testid="captcha-token-header-off"
            disabled={disabled}
            checked={form.headerOff}
            onChange={(headerOff) => onChange({ ...form, headerOff })}
          />
        </div>
        <div className="captcha-token-field">
          <Field
            label={t("tokenJson")}
            hint={t("tokenJsonHint")}
            error={
              problems.jsonField === undefined
                ? undefined
                : problemText(t, problems.jsonField)
            }
          >
            <TextInput
              placeholder={t("phJsonField")}
              data-testid="captcha-token-json"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled || form.jsonOff}
              value={form.jsonField}
              onChange={(jsonField) => onChange({ ...form, jsonField })}
            />
          </Field>
          <Checkbox
            label={t("tokenJsonOff")}
            data-testid="captcha-token-json-off"
            disabled={disabled}
            checked={form.jsonOff}
            onChange={(jsonOff) => onChange({ ...form, jsonOff })}
          />
        </div>
        <div className="form-grid-wide">
          <Checkbox
            label={t("tokenField")}
            data-testid="captcha-token-field"
            disabled={disabled}
            checked={form.field}
            onChange={(field) => onChange({ ...form, field })}
          />
        </div>
      </div>
    </Card>
  );
}

/** What is being edited: a rule's index, or a new one. */
type Editing = { readonly index: number | null } | null;

/** See the module's description. */
export function CaptchaTab() {
  const t = useText(CAPTCHA_TEXT);
  const editor = usePolicyEditor();
  const canAgents = useGlobalCanFn()("agents:read");
  const service = editor.scope.startsWith("service:")
    ? editor.scope.slice("service:".length)
    : undefined;
  const reported = useReportedProviders(canAgents, service);
  const section = isObject(editor.working.captcha)
    ? editor.working.captcha
    : undefined;
  const rules = captchaRulesOf(editor.working);
  const indexed = rules.map((rule, index) => ({ rule, index }));
  const page = useClientPage(indexed, PAGE_SIZE);
  const [editing, setEditing] = useState<Editing>(null);
  // The token settings come from the draft; a field that does not check
  // out yet is kept here until it does, then written.
  const [tokenDraft, setTokenDraft] = useState<CaptchaTokenForm | null>(null);
  const token = tokenDraft ?? tokenForm(section);
  const disabled = !editor.canEdit;
  const canLock = service === undefined;
  const inherited = inheritedCaptchaRules(editor.effective, editor.scope);
  const tokenOut = tokenJson(token);

  const write = (
    next: readonly CaptchaRuleJson[],
    nextToken: JsonObject | undefined = tokenOut,
  ) => editor.set(["captcha"], withCaptcha(section, next, nextToken));

  const add = (
    <Button
      size="sm"
      variant="primary"
      data-testid="captcha-rule-add"
      onClick={() => setEditing({ index: null })}
    >
      {t("add")}
    </Button>
  );

  return (
    <div
      className="policy-tab captcha-tab"
      data-testid="tab-captcha"
    >
      <p>{t("intro")}</p>
      {canAgents ? (
        <section
          aria-labelledby="captcha-providers-heading"
          className="captcha-providers-section"
        >
          <h3 id="captcha-providers-heading">{t("providersHeading")}</h3>
          <ReportedList
            reported={reported}
            t={t}
          />
        </section>
      ) : null}
      <section className="captcha-rules">
        {rules.length > 0 && !disabled ? (
          <div className="policy-row-actions">{add}</div>
        ) : null}
        <Table
          label={t("rulesLabel")}
          testId="captcha-rules"
          empty={
            rules.length === 0 ? (
              <EmptyState
                title={t("emptyTitle")}
                description={disabled ? t("emptyReadOnly") : t("emptyText")}
                action={disabled ? undefined : add}
              />
            ) : undefined
          }
        >
          <thead>
            <tr>
              <th scope="col">{t("colRule")}</th>
              <th scope="col">{t("colCovers")}</th>
              <th scope="col">{t("colProviders")}</th>
              <th
                scope="col"
                data-priority="2"
              >
                {t("colAsks")}
              </th>
              <th scope="col">{t("colMode")}</th>
              {disabled ? null : <th scope="col">{t("colActions")}</th>}
            </tr>
          </thead>
          <tbody>
            {page.rows.map(({ rule, index }) => {
              const id = plainText(rule.id);
              const issues = ruleIssues(editor.issuesAt, index);
              return (
                <tr
                  key={id === "" ? index : id}
                  data-testid={`captcha-rule-${id}`}
                >
                  <td>
                    <code>{id}</code>
                    {rule.locked === true ? (
                      <>
                        {" "}
                        <Badge tone="info">{t("lockedBadge")}</Badge>
                      </>
                    ) : null}
                    {issues.length === 0 ? null : (
                      <ul
                        className="warning"
                        aria-label={t("issuesLabel", { rule: id })}
                        data-testid={`captcha-rule-issues-${id}`}
                      >
                        {issues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="captcha-covers">{coversText(t, rule)}</td>
                  <td>
                    <code>{providersOf(rule).join(", ")}</code>
                  </td>
                  <td>{asksText(t, rule)}</td>
                  <td>
                    <ModeBadge
                      mode={rule.mode}
                      t={t}
                    />
                  </td>
                  {disabled ? null : (
                    <td>
                      <div className="policy-row-actions">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("moveUp", { rule: id })}
                          data-testid={`captcha-rule-up-${id}`}
                          disabled={index === 0}
                          onClick={() =>
                            write(moveCaptchaRule(rules, index, -1))
                          }
                        >
                          ↑
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("moveDown", { rule: id })}
                          data-testid={`captcha-rule-down-${id}`}
                          disabled={index === rules.length - 1}
                          onClick={() =>
                            write(moveCaptchaRule(rules, index, 1))
                          }
                        >
                          ↓
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          data-testid={`captcha-rule-edit-${id}`}
                          onClick={() => setEditing({ index })}
                        >
                          {t("edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          data-testid={`captcha-rule-remove-${id}`}
                          onClick={() =>
                            write(rules.filter((_, i) => i !== index))
                          }
                        >
                          {t("remove")}
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
        {page.total > PAGE_SIZE ? (
          <Pager
            label={t("pagerLabel")}
            offset={page.offset}
            limit={page.limit}
            total={page.total}
            itemCount={page.rows.length}
            onChange={page.onChange}
          />
        ) : null}
      </section>
      {inherited.length === 0 ? null : (
        <section aria-labelledby="captcha-inherited-heading">
          <h3 id="captcha-inherited-heading">{t("inheritedHeading")}</h3>
          <Table
            label={t("inheritedLabel")}
            testId="captcha-rules-inherited"
          >
            <thead>
              <tr>
                <th scope="col">{t("colRule")}</th>
                <th scope="col">{t("colFrom")}</th>
                <th scope="col">{t("colCovers")}</th>
                <th scope="col">{t("colProviders")}</th>
                <th scope="col">{t("colMode")}</th>
              </tr>
            </thead>
            <tbody>
              {inherited.map(({ rule, origin, locked }) => (
                <tr key={`${origin}-${plainText(rule.id)}`}>
                  <td>
                    <code>{plainText(rule.id)}</code>
                    {locked ? (
                      <>
                        {" "}
                        <Badge tone="info">{t("lockedInherited")}</Badge>
                      </>
                    ) : null}
                  </td>
                  <td>{scopeLabel(origin)}</td>
                  <td className="captcha-covers">{coversText(t, rule)}</td>
                  <td>
                    <code>{providersOf(rule).join(", ")}</code>
                  </td>
                  <td>
                    <ModeBadge
                      mode={rule.mode}
                      t={t}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}
      <TokenSettings
        form={token}
        disabled={disabled}
        t={t}
        onChange={(next) => {
          if (Object.keys(tokenProblems(next)).length === 0) {
            setTokenDraft(null);
            write(rules, tokenJson(next));
          } else {
            setTokenDraft(next);
          }
        }}
      />
      <CaptchaRuleDialog
        open={editing !== null}
        rule={
          editing === null || editing.index === null
            ? undefined
            : rules[editing.index]
        }
        takenIds={rules
          .filter((_, i) => editing === null || i !== editing.index)
          .map((rule) => plainText(rule.id))}
        reported={canAgents ? reported.providers : undefined}
        canLock={canLock}
        onClose={() => setEditing(null)}
        onApply={(rule) => {
          if (editing === null) return;
          write(putCaptchaRule(rules, editing.index, rule));
          setEditing(null);
        }}
      />
    </div>
  );
}
