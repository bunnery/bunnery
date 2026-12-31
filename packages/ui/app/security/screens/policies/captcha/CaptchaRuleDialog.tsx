/**
 * The dialog that adds or edits one CAPTCHA rule: what it covers (a route
 * profile, a request condition, or both), its provider and alternatives
 * (chosen from what the services report when the agents report any), what
 * the answer must carry (an action, a lowest score and an escalation, each
 * shown only when the provider's answers can carry it), when it asks, what
 * a provider outage does, how long a pass is remembered, its mode and its
 * lock. **Apply** puts it into the draft once every field checks out;
 * nothing is saved here.
 */
import type { JsonObject } from "../paths";
import type { ReactNode } from "react";
import type { ReportedProvider } from "../../../captcha/reported";
import type {
  ByKind,
  CaptchaField,
  CaptchaProblems,
  CaptchaRuleForm,
  CaptchaRuleJson,
  ModeKind,
  OutageKind,
  RequireKind,
} from "./model";
import { useState } from "react";
import { Button } from "../../../../kit/components/Button";
import { Dialog, DialogPresence } from "../../../../kit/components/Dialog";
import { Field } from "../../../../kit/components/Field";
import { Checkbox, Select, TextInput } from "../../../../kit/components/inputs";
import { useText } from "../../../../kit/i18n/context";
import { MatcherBuilder } from "../../rules/MatcherBuilder";
import {
  captchaForm,
  captchaRuleJson,
  newCaptchaRule,
  plainText,
} from "./model";
import { problemText } from "./say";
import { CAPTCHA_TEXT } from "./text";

/** Props of {@link CaptchaRuleDialog}. */
export interface CaptchaRuleDialogProps {
  /** Whether it shows. */
  open: boolean;
  /** The rule edited; `undefined` for a new one. */
  rule: CaptchaRuleJson | undefined;
  /** The other rules' ids in this scope. */
  takenIds: readonly string[];
  /** The providers the services report; `undefined` when not known. */
  reported: readonly ReportedProvider[] | undefined;
  /** Whether the scope may lock a rule for the scopes below. */
  canLock: boolean;
  /** Called on Cancel, Escape or the backdrop. */
  onClose: () => void;
  /** Called with the rule to put into the draft. */
  onApply: (rule: JsonObject) => void;
}

/** See the module's description. */
export function CaptchaRuleDialog(props: CaptchaRuleDialogProps) {
  return (
    <DialogPresence open={props.open}>
      <OpenRuleDialog {...props} />
    </DialogPresence>
  );
}

/** The dialog while it shows, its form fresh on each opening. */
function OpenRuleDialog({
  rule,
  takenIds,
  reported,
  canLock,
  onClose,
  onApply,
}: CaptchaRuleDialogProps) {
  const t = useText(CAPTCHA_TEXT);
  const [form, setForm] = useState<CaptchaRuleForm>(() =>
    rule === undefined ? newCaptchaRule() : captchaForm(rule),
  );
  const [problems, setProblems] = useState<CaptchaProblems>({});
  const [tried, setTried] = useState(false);
  const context = { takenIds, reported };
  const set = <K extends keyof CaptchaRuleForm>(
    key: K,
    value: CaptchaRuleForm[K],
  ) => {
    const next = { ...form, [key]: value };
    setForm(next);
    if (tried) {
      const out = captchaRuleJson(next, context, rule);
      setProblems("problems" in out ? out.problems : {});
    }
  };
  const apply = () => {
    setTried(true);
    const out = captchaRuleJson(form, context, rule);
    if ("problems" in out) {
      setProblems(out.problems);
      return;
    }
    onApply(out.rule);
  };
  const error = (field: CaptchaField): ReactNode => {
    const problem = problems[field];
    return problem === undefined ? undefined : problemText(t, problem);
  };
  const known = reported?.find((p) => p.provider === form.provider.trim());
  const choices =
    reported !== undefined && reported.length > 0 ? reported : undefined;
  const providerSelect = (
    value: string,
    onChange: (value: string) => void,
    placeholder: string,
    testId: string,
  ) =>
    choices === undefined ? (
      <TextInput
        placeholder={t("phProvider")}
        data-testid={testId}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={onChange}
      />
    ) : (
      <Select
        placeholder={placeholder}
        data-testid={testId}
        className="input--md"
        options={[
          ...choices.map((p) => ({
            value: p.provider,
            label: t("providerOption", { provider: p.provider, kind: p.kind }),
          })),
          ...(value !== "" && !choices.some((p) => p.provider === value)
            ? [{ value }]
            : []),
        ]}
        value={value}
        onChange={onChange}
      />
    );
  const showScore = known === undefined || known.score;
  const showAction = known === undefined || known.action;
  const anyProblem = Object.keys(problems).length > 0;

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={
        rule === undefined
          ? t("dialogNew")
          : t("dialogEdit", { rule: plainText(rule.id) })
      }
      description={t("dialogDescription")}
      footer={
        <>
          <Button
            variant="ghost"
            data-testid="captcha-rule-cancel"
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            data-testid="captcha-rule-apply"
            onClick={apply}
          >
            {t("apply")}
          </Button>
        </>
      }
    >
      <div
        className="captcha-rule-form"
        data-testid="captcha-rule-form"
      >
        {anyProblem ? (
          <p
            role="alert"
            className="warning"
            data-testid="captcha-rule-problems"
          >
            {t("errorsSummary")}
          </p>
        ) : null}
        <div className="form-grid">
          <Field
            label={t("fieldId")}
            required
            error={error("id")}
          >
            <TextInput
              placeholder={t("phId")}
              data-testid="captcha-rule-id"
              autoComplete="off"
              spellCheck={false}
              value={form.id}
              onChange={(value) => set("id", value)}
            />
          </Field>
          <Field
            label={t("fieldMode")}
            hint={t("modeHint")}
          >
            <Select<ModeKind>
              alwaysSet
              data-testid="captcha-rule-mode"
              className="input--md"
              options={[
                { value: "enforce", label: t("modeEnforce") },
                { value: "dryRun", label: t("modeDryRun") },
                { value: "off", label: t("modeOff") },
              ]}
              value={form.mode}
              onChange={(value) => set("mode", value)}
            />
          </Field>
        </div>

        <fieldset className="policy-group">
          <legend>{t("fieldsetCovers")}</legend>
          <p className="muted">{t("coversHint")}</p>
          {problems.covers === undefined ? null : (
            <p
              className="field-error"
              role="alert"
              data-testid="captcha-rule-covers-error"
            >
              {error("covers")}
            </p>
          )}
          <Field
            label={t("fieldProfile")}
            hint={t("profileHint")}
            error={error("profile")}
          >
            <TextInput
              placeholder={t("phProfile")}
              data-testid="captcha-rule-profile"
              autoComplete="off"
              spellCheck={false}
              className="input--md"
              value={form.profile}
              onChange={(value) => set("profile", value)}
            />
          </Field>
          <Checkbox
            label={t("fieldUseWhen")}
            data-testid="captcha-rule-use-when"
            checked={form.useWhen}
            onChange={(value) => set("useWhen", value)}
          />
          {form.useWhen ? (
            <div className="captcha-when">
              <MatcherBuilder
                value={form.when}
                onChange={(when) => set("when", when)}
              />
              {problems.when === undefined ? null : (
                <p
                  className="field-error"
                  role="alert"
                >
                  {error("when")}
                </p>
              )}
            </div>
          ) : null}
        </fieldset>

        <fieldset className="policy-group">
          <legend>{t("fieldsetProvider")}</legend>
          <div className="form-grid">
            <Field
              label={t("fieldProvider")}
              hint={t("providerHint")}
              required
              error={error("provider")}
            >
              {providerSelect(
                form.provider,
                (value) => set("provider", value),
                t("chooseProvider"),
                "captcha-rule-provider",
              )}
            </Field>
            <Field
              label={t("fieldAlternatives")}
              hint={t("alternativesHint")}
              error={error("alternatives")}
            >
              <TextInput
                placeholder={t("phAlternatives")}
                data-testid="captcha-rule-alternatives"
                autoComplete="off"
                spellCheck={false}
                value={form.alternatives}
                onChange={(value) => set("alternatives", value)}
              />
            </Field>
            {showAction ? (
              <Field
                label={t("fieldAction")}
                hint={t("actionHint")}
                error={error("action")}
              >
                <TextInput
                  placeholder={t("phAction")}
                  data-testid="captcha-rule-action"
                  autoComplete="off"
                  spellCheck={false}
                  className="input--md"
                  value={form.action}
                  onChange={(value) => set("action", value)}
                />
              </Field>
            ) : null}
            {showScore ? (
              <Field
                label={t("fieldMinScore")}
                hint={t("minScoreHint")}
                error={error("minScore")}
              >
                <TextInput
                  placeholder={t("phMinScore")}
                  data-testid="captcha-rule-min-score"
                  inputMode="decimal"
                  autoComplete="off"
                  className="input--sm"
                  value={form.minScore}
                  onChange={(value) => set("minScore", value)}
                />
              </Field>
            ) : null}
            {showScore ? (
              <div className="form-grid-wide">
                <Checkbox
                  label={t("fieldEscalate")}
                  data-testid="captcha-rule-escalate"
                  checked={form.escalate}
                  onChange={(value) => set("escalate", value)}
                />
              </div>
            ) : null}
            {showScore && form.escalate ? (
              <>
                <Field
                  label={t("fieldEscalateBelow")}
                  required
                  error={error("escalateBelow")}
                >
                  <TextInput
                    placeholder={t("phEscalateBelow")}
                    data-testid="captcha-rule-escalate-below"
                    inputMode="decimal"
                    autoComplete="off"
                    className="input--sm"
                    value={form.escalateBelow}
                    onChange={(value) => set("escalateBelow", value)}
                  />
                </Field>
                <Field
                  label={t("fieldEscalateTo")}
                  required
                  error={error("escalateTo")}
                >
                  {providerSelect(
                    form.escalateTo,
                    (value) => set("escalateTo", value),
                    t("chooseEscalateTo"),
                    "captcha-rule-escalate-to",
                  )}
                </Field>
              </>
            ) : null}
          </div>
        </fieldset>

        <fieldset className="policy-group">
          <legend>{t("fieldsetRequire")}</legend>
          <div className="form-grid">
            <Field label={t("fieldRequire")}>
              <Select<RequireKind>
                alwaysSet
                data-testid="captcha-rule-require"
                className="input--md"
                options={[
                  { value: "always", label: t("requireAlways") },
                  { value: "afterFailures", label: t("requireAfterFailures") },
                  { value: "onRisk", label: t("requireOnRisk") },
                  { value: "onChallenge", label: t("requireOnChallenge") },
                ]}
                value={form.require}
                onChange={(value) => set("require", value)}
              />
            </Field>
            {form.require === "onRisk" ? (
              <Field
                label={t("fieldRiskAt")}
                hint={t("riskAtHint")}
                required
                error={error("riskAt")}
              >
                <TextInput
                  placeholder={t("phRiskAt")}
                  data-testid="captcha-rule-risk-at"
                  inputMode="decimal"
                  autoComplete="off"
                  className="input--sm"
                  value={form.riskAt}
                  onChange={(value) => set("riskAt", value)}
                />
              </Field>
            ) : null}
            {form.require === "afterFailures" ? (
              <>
                <Field
                  label={t("fieldAfterFailures")}
                  required
                  error={error("afterFailures")}
                >
                  <TextInput
                    placeholder={t("phAfterFailures")}
                    data-testid="captcha-rule-after-failures"
                    inputMode="numeric"
                    autoComplete="off"
                    className="input--sm"
                    value={form.afterFailures}
                    onChange={(value) => set("afterFailures", value)}
                  />
                </Field>
                <Field
                  label={t("fieldWindow")}
                  required
                  error={error("window")}
                >
                  <TextInput
                    placeholder={t("phDuration")}
                    data-testid="captcha-rule-window"
                    autoComplete="off"
                    className="input--sm"
                    value={form.window}
                    onChange={(value) => set("window", value)}
                  />
                </Field>
                <Field label={t("fieldBy")}>
                  <Select<ByKind>
                    alwaysSet
                    data-testid="captcha-rule-by"
                    className="input--md"
                    options={[
                      { value: "address", label: t("byAddress") },
                      { value: "username", label: t("byUsername") },
                      { value: "both", label: t("byBoth") },
                    ]}
                    value={form.by}
                    onChange={(value) => set("by", value)}
                  />
                </Field>
                <Field
                  label={t("fieldFor")}
                  required
                  error={error("forDuration")}
                >
                  <TextInput
                    placeholder={t("phDuration")}
                    data-testid="captcha-rule-for"
                    autoComplete="off"
                    className="input--sm"
                    value={form.forDuration}
                    onChange={(value) => set("forDuration", value)}
                  />
                </Field>
              </>
            ) : null}
          </div>
        </fieldset>

        <fieldset className="policy-group">
          <legend>{t("fieldsetOutage")}</legend>
          <div className="form-grid">
            <Field label={t("fieldOnUnavailable")}>
              <Select<OutageKind>
                alwaysSet
                data-testid="captcha-rule-on-unavailable"
                className="input--md"
                options={[
                  { value: "closed", label: t("unavailableClosed") },
                  { value: "open", label: t("unavailableOpen") },
                  { value: "fallback", label: t("unavailableFallback") },
                ]}
                value={form.onUnavailable}
                onChange={(value) => set("onUnavailable", value)}
              />
            </Field>
            {form.onUnavailable === "fallback" ? (
              <Field
                label={t("fieldFallback")}
                required
                error={error("fallback")}
              >
                {providerSelect(
                  form.fallback,
                  (value) => set("fallback", value),
                  t("chooseFallback"),
                  "captcha-rule-fallback",
                )}
              </Field>
            ) : null}
            <Field
              label={t("fieldRemember")}
              hint={t("rememberHint")}
              error={error("remember")}
            >
              <TextInput
                placeholder={t("phRemember")}
                data-testid="captcha-rule-remember"
                autoComplete="off"
                className="input--sm"
                value={form.remember}
                onChange={(value) => set("remember", value)}
              />
            </Field>
          </div>
        </fieldset>

        {canLock ? (
          <Checkbox
            label={t("fieldLocked")}
            data-testid="captcha-rule-locked"
            checked={form.locked}
            onChange={(value) => set("locked", value)}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
