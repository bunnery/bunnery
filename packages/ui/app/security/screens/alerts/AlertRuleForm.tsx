/**
 * An alert rule, made or changed (`PUT /alerts/rules/:id`, `revision: null`
 * to make it): its id (when new), title, scope, severity, what it watches
 * (the condition's fields by kind), its channels and whether it is on.
 * Read-only without `alerts:write` on the rule's scope; **Delete** with it.
 * A rule changed elsewhere meanwhile is a `409`, said so. Laid out on the
 * kit's DetailLayout (layout PR 5c): the form in the main column; a rule
 * that exists has its status in the side. Save (and Delete, for a rule that
 * exists) sit in the sticky action bar under the form (layout PR 7), as on
 * every other form.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DetailLayout } from "../../../kit/components/DetailLayout";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { useSecurityClient } from "../../context";
import { useScopeCan } from "../../meta/useScopeCan";
import { Link } from "../../router";
import { useNavigate } from "../../routing";
import { isScope, scopeLabel } from "../../scope/scope";
import type { AlertRuleDto } from "./alertQueries";
import { alertKeys, conditionJson, ruleCondition } from "./alertQueries";
import type { ConditionFields } from "./conditionForm";
import {
  CONDITION_LABELS,
  CONDITION_TYPES,
  conditionOf,
  emptyCondition,
  fieldsOf,
} from "./conditionForm";
import {
  ALERT_CONDITIONS_TEXT,
  ALERT_RULE_FORM_TEXT,
  ALERTS_TEXT,
} from "./text";
import { oneOf } from "../../json";

/** The condition's fields typed as free text. */
type TextField = Exclude<keyof ConditionFields, "type" | "source">;

/** An alert rule's or channel's id. */
const ALERT_ID = /^[a-z\d][\w.-]{0,63}$/i;

/** The severities, lowest first. */
const SEVERITIES = ["info", "warning", "critical"] as const;

/** Which bans a ban storm counts: any, automatic or manual. */
const BAN_SOURCES = ["", "auto", "manual"] as const;

/** Props of {@link AlertRuleForm}. */
export interface AlertRuleFormProps {
  /** The id in the path, or `new`. */
  id: string;
  /** The scope on screen: a new rule watches it by default. */
  scope: string;
}

/** See the module's description. */
export function AlertRuleForm({ scope, id }: AlertRuleFormProps) {
  const t = useText(ALERT_RULE_FORM_TEXT);
  const fresh = id === "new";
  const { client } = useSecurityClient();
  const rule = useQuery({
    queryKey: alertKeys.rule(id),
    enabled: !fresh,
    queryFn: ({ signal }) =>
      dataOf(client.get("/alerts/rules/:id", { params: { id }, signal })),
  });
  const back = (
    <p>
      <Link to={`/alerts/rules?scope=${encodeURIComponent(scope)}`}>
        {t("back")}
      </Link>
    </p>
  );
  if (!fresh && rule.isPending) return <Spinner label={t("loading")} />;
  if (!fresh && rule.isError) {
    return (
      <div className="screen">
        {back}
        <ErrorView
          headingLevel={2}
          error={rule.error}
          title={t("loadFailed")}
          onRetry={() => void rule.refetch()}
        />
      </div>
    );
  }
  return (
    <div
      className="screen"
      data-testid="alert-rule-form"
    >
      {back}
      <RuleEditor
        key={rule.data?.revision ?? "new"}
        scope={scope}
        rule={fresh ? null : (rule.data ?? null)}
      />
    </div>
  );
}

/** The form, for a rule read (or `null` for a new one). */
function RuleEditor({
  scope,
  rule,
}: {
  scope: string;
  rule: AlertRuleDto | null;
}) {
  const t = useText(ALERT_RULE_FORM_TEXT);
  const ta = useText(ALERTS_TEXT);
  const tc = useText(ALERT_CONDITIONS_TEXT);
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [id, setId] = useState(rule?.id ?? "");
  const [title, setTitle] = useState(rule?.title ?? "");
  const [ruleScope, setRuleScope] = useState(rule?.scope ?? scope);
  const [severity, setSeverity] = useState<"info" | "warning" | "critical">(
    rule?.severity ?? "warning",
  );
  const [fields, setFields] = useState<ConditionFields>(() => {
    const stored = rule === null ? undefined : ruleCondition(rule);
    return stored === undefined ? emptyCondition() : fieldsOf(stored);
  });
  const [channels, setChannels] = useState<string[]>([
    ...(rule?.channels ?? []),
  ]);
  const [enabled, setEnabled] = useState(rule?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const can = useScopeCan(rule?.scope ?? ruleScope);
  const canWrite = can("alerts:write");
  const choices = useQuery({
    queryKey: alertKeys.channelChoices(),
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      dataOf(client.get("/alerts/channels", { query: { limit: 200 }, signal })),
  });
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  const set = <K extends keyof ConditionFields>(
    key: K,
    value: ConditionFields[K],
  ) => setFields((old) => ({ ...old, [key]: value }));
  const save = async () => {
    setError(null);
    const ruleId = rule?.id ?? id.trim();
    if (!ALERT_ID.test(ruleId)) {
      setError(t("idInvalid"));
      return;
    }
    if (title.trim() === "") {
      setError(t("titleRequired"));
      return;
    }
    if (!isScope(ruleScope)) {
      setError(t("scopeInvalid"));
      return;
    }
    const condition = conditionOf(fields);
    if ("error" in condition) {
      setError(condition.error);
      return;
    }
    setBusy(true);
    try {
      await dataOf(
        client.put("/alerts/rules/:id", {
          params: { id: ruleId },
          body: {
            title: title.trim(),
            scope: ruleScope,
            severity,
            condition: conditionJson(condition.condition),
            channels,
            enabled,
            revision: rule?.revision ?? null,
          },
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ["alerts"] });
      navigate(`/alerts/rules?${scopeQuery}`);
    } catch (failure) {
      setError(
        isApiError(failure)
          ? failure.status === 409
            ? t("conflict")
            : (failure.detail ?? failure.title)
          : t("notSaved"),
      );
    } finally {
      setBusy(false);
    }
  };
  const field = (label: string, key: TextField, example: string) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        className="input"
        value={fields[key]}
        disabled={!canWrite}
        data-testid={`condition-${key}`}
        placeholder={example}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const metricFields = (
    <>
      {field(t("metric"), "metric", t("metricExample"))}
      {field(t("dims"), "dims", t("dimsExample"))}
    </>
  );
  /** The form's id: the action bar's Save, outside it, submits it. */
  const formId = useId();
  // The side column, for a rule that exists: what it is now.
  const side =
    rule === null ? null : (
      <Card title={t("statusTitle")}>
        <dl
          className="kv kv-grid"
          data-testid="rule-status"
        >
          <dt>{t("state")}</dt>
          <dd>{rule.enabled ? ta("on") : ta("off")}</dd>
          <dt>{t("severity")}</dt>
          <dd>{ta("severity", { severity: rule.severity })}</dd>
          <dt>{t("scope")}</dt>
          <dd>{scopeLabel(rule.scope)}</dd>
          <dt>{t("channels")}</dt>
          <dd>
            {rule.channels.length === 0
              ? t("noChannels")
              : rule.channels.join(", ")}
          </dd>
        </dl>
      </Card>
    );
  return (
    <>
      <DetailLayout {...(side === null ? {} : { side })}>
        <Card title={rule === null ? t("newTitle") : rule.title}>
          <form
            id={formId}
            className="form-grid"
            aria-label={t("formLabel")}
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {rule === null ? (
              <label className="field">
                <span className="field-label">{ta("idLabel")}</span>
                <input
                  placeholder={t("idExample")}
                  className="input"
                  value={id}
                  required
                  data-testid="rule-id"
                  onChange={(e) => setId(e.target.value)}
                />
              </label>
            ) : null}
            <label className="field">
              <span className="field-label">{t("title")}</span>
              <input
                placeholder={t("titleExample")}
                className="input"
                value={title}
                disabled={!canWrite}
                data-testid="rule-title"
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">{t("scope")}</span>
              <input
                placeholder={t("scopeExample")}
                className="input"
                value={ruleScope}
                disabled={!canWrite}
                data-testid="rule-scope"
                onChange={(e) => setRuleScope(e.target.value.trim())}
              />
            </label>
            <label className="field">
              <span className="field-label">{t("severity")}</span>
              <select
                data-always-set
                className="input"
                value={severity}
                disabled={!canWrite}
                data-testid="rule-severity"
                onChange={(e) => {
                  const next = oneOf(SEVERITIES, e.target.value);
                  if (next !== undefined) setSeverity(next);
                }}
              >
                <option value="info">
                  {ta("severityOption", { severity: "info" })}
                </option>
                <option value="warning">
                  {ta("severityOption", { severity: "warning" })}
                </option>
                <option value="critical">
                  {ta("severityOption", { severity: "critical" })}
                </option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">{t("watches")}</span>
              <select
                data-always-set
                className="input"
                value={fields.type}
                disabled={!canWrite}
                data-testid="condition-type"
                onChange={(e) => {
                  const type = oneOf(CONDITION_TYPES, e.target.value);
                  if (type !== undefined)
                    setFields((old) => ({ ...old, type }));
                }}
              >
                {CONDITION_TYPES.map((type) => (
                  <option
                    key={type}
                    value={type}
                  >
                    {tc(CONDITION_LABELS[type])}
                  </option>
                ))}
              </select>
            </label>
            {fields.type === "threshold" || fields.type === "rate" ? (
              <>
                {metricFields}
                {field(t("windowMinutes"), "windowMinutes", t("windowExample"))}
                {field(
                  fields.type === "rate" ? t("perMinute") : t("total"),
                  "value",
                  fields.type === "rate"
                    ? t("perMinuteExample")
                    : t("totalExample"),
                )}
                {fields.type === "threshold" ? (
                  <>
                    {field(t("groupBy"), "groupBy", t("groupByExample"))}
                    {field(t("prefix"), "prefix", t("prefixExample"))}
                  </>
                ) : null}
              </>
            ) : null}
            {fields.type === "baseline" ? (
              <>
                {metricFields}
                {field(
                  t("totalMetric"),
                  "totalMetric",
                  t("totalMetricExample"),
                )}
                {field(t("totalDims"), "totalDims", t("totalDimsExample"))}
                {field(t("windowMinutes"), "windowMinutes", t("windowExample"))}
                {field(
                  t("baselineDays"),
                  "baselineDays",
                  t("baselineDaysExample"),
                )}
                {field(t("factor"), "factor", t("factorExample"))}
                {field(t("minimum"), "minimum", t("minimumExample"))}
              </>
            ) : null}
            {fields.type === "sustained" ? (
              <>
                {metricFields}
                {field(t("hours"), "hours", t("hoursExample"))}
                {field(t("groupBy"), "groupBy", t("sustainedGroupByExample"))}
              </>
            ) : null}
            {fields.type === "banStorm" ? (
              <>
                {field(t("windowMinutes"), "windowMinutes", t("windowExample"))}
                {field(t("bans"), "value", t("bansExample"))}
                <label className="field">
                  <span className="field-label">{t("source")}</span>
                  <select
                    className="input"
                    value={fields.source}
                    disabled={!canWrite}
                    data-testid="condition-source"
                    onChange={(e) => {
                      const source = oneOf(BAN_SOURCES, e.target.value);
                      if (source !== undefined) set("source", source);
                    }}
                  >
                    <option value="">{ta("any")}</option>
                    <option value="auto">{t("sourceAuto")}</option>
                    <option value="manual">{t("sourceManual")}</option>
                  </select>
                </label>
              </>
            ) : null}
            {fields.type === "agentSilent"
              ? field(t("silentFor"), "afterMinutes", t("silentForExample"))
              : null}
            {fields.type === "agentWarning" ? (
              <>
                {field(t("kinds"), "kinds", t("kindsExample"))}
                {field(t("maxAge"), "maxAgeMinutes", t("maxAgeExample"))}
              </>
            ) : null}
            <fieldset
              className="form-grid-wide"
              disabled={!canWrite}
            >
              <legend>{t("channels")}</legend>
              {(choices.data?.items ?? []).length === 0 ? (
                <p className="muted">{t("noChannelChoice")}</p>
              ) : (
                (choices.data?.items ?? []).map((channel) => (
                  <label key={channel.id}>
                    <input
                      type="checkbox"
                      checked={channels.includes(channel.id)}
                      data-testid={`rule-channel-${channel.id}`}
                      onChange={(e) =>
                        setChannels((old) =>
                          e.target.checked
                            ? [...old, channel.id]
                            : old.filter((item) => item !== channel.id),
                        )
                      }
                    />{" "}
                    {t("channelChoice", {
                      name: channel.name,
                      type: channel.type,
                    })}
                  </label>
                ))
              )}
            </fieldset>
            <label className="form-grid-wide">
              <input
                type="checkbox"
                checked={enabled}
                disabled={!canWrite}
                data-testid="rule-enabled"
                onChange={(e) => setEnabled(e.target.checked)}
              />{" "}
              {t("enabled")}
            </label>
            {error === null ? null : (
              <p
                className="form-grid-wide"
                role="alert"
              >
                {error}
              </p>
            )}
          </form>
        </Card>
        {canWrite ? (
          <div className="action-bar">
            {rule === null ? null : (
              <Button
                size="sm"
                variant="danger"
                data-testid="rule-delete"
                onClick={() => setDeleting(true)}
              >
                {ta("delete")}
              </Button>
            )}
            <div className="action-bar-actions">
              <Button
                type="submit"
                form={formId}
                size="sm"
                variant="primary"
                disabled={busy}
                data-testid="rule-save"
              >
                {busy ? t("saving") : rule === null ? t("make") : ta("save")}
              </Button>
            </div>
          </div>
        ) : null}
      </DetailLayout>
      {rule !== null && canWrite ? (
        <ConfirmDialog
          open={deleting}
          onClose={() => setDeleting(false)}
          variant="danger"
          title={t("deleteTitle", { title: rule.title })}
          confirmLabel={ta("delete")}
          pendingLabel={ta("deleting")}
          onConfirm={async () => {
            await dataOf(
              client.delete("/alerts/rules/:id", {
                params: { id: rule.id },
                query: { revision: rule.revision },
              }),
            );
            await queryClient.invalidateQueries({ queryKey: ["alerts"] });
            navigate(`/alerts/rules?${scopeQuery}`);
          }}
        >
          <p>{t("deleteBody")}</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
