/**
 * The request-rule editor (ui.md §4.3, layers.md L7): a rule's id, what a
 * hit does, its mode, weight, refusal, a ban's length, crawlers, whether
 * the scopes below may override it, and its condition in the matcher
 * builder. It is controlled (`value`, `onChange`, the form as typed;
 * `ruleJson` turns it into the policy's JSON), so each caller adapts it:
 * {@link RuleEditorForm} saves one rule into the scope's draft (the rules
 * screen), and `RequestRulesEditor` edits the whole list for U4's policy
 * editor, through its `set`. Its fields are a form grid, short ones sized
 * to what they hold, and the form's Save and Cancel sit in a sticky action
 * bar (layout PR 5d).
 */
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { useText } from "../../../kit/i18n";
import type { PolicyRequestRule, RuleForm, RuleJson } from "./ruleModel";
import { MatcherBuilder } from "./MatcherBuilder";
import {
  newRule,
  RULE_ACTIONS,
  RULE_CRAWLERS,
  RULE_MODES,
  ruleForm,
  ruleJson,
} from "./ruleModel";
import { oneOf } from "../../json";
import { RULE_EDITOR_TEXT } from "./ruleEditorText";

/** What each action does, for people: its message. */
const ACTION_LABELS = {
  block: "actionBlock",
  challenge: "actionChallenge",
  captcha: "actionCaptcha",
  ban: "actionBan",
  drop: "actionDrop",
  log: "actionLog",
} as const satisfies Record<
  RuleForm["action"],
  keyof typeof RULE_EDITOR_TEXT.messages
>;

/** What each mode means, for people: its message. */
const MODE_LABELS = {
  enforce: "modeEnforce",
  dryRun: "modeDryRun",
  off: "modeOff",
} as const satisfies Record<
  RuleForm["mode"],
  keyof typeof RULE_EDITOR_TEXT.messages
>;

/** The problem codes a refusal carries when none is given (identifiers, shown as they are): a ban's, and a block's or challenge's. */
const DEFAULT_CODES = { ban: "banned", other: "blocked" } as const;

/** Props of {@link RuleEditor}. */
export interface RuleEditorProps {
  /** The rule as typed. */
  value: RuleForm;
  /** Called with the changed form. */
  onChange: (value: RuleForm) => void;
  /** Whether the scope may lock it for the scopes below (global and groups). */
  canLock: boolean;
  /** Read-only. */
  disabled?: boolean;
}

/** See the module's description. */
export function RuleEditor({
  value: form,
  onChange,
  canLock,
  disabled = false,
}: RuleEditorProps) {
  const t = useText(RULE_EDITOR_TEXT);
  const set = <K extends keyof RuleForm>(key: K, value: RuleForm[K]) =>
    onChange({ ...form, [key]: value });
  return (
    <div
      className="rule-editor"
      data-testid="rule-editor"
    >
      <div className="form-grid">
        <label className="field">
          <span className="field-label">{t("id")}</span>
          <input
            placeholder={t("idPlaceholder")}
            className="input"
            value={form.id}
            disabled={disabled}
            required
            data-testid="rule-id"
            onChange={(e) => set("id", e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">{t("action")}</span>
          <select
            data-always-set
            className="input input--md"
            value={form.action}
            disabled={disabled}
            data-testid="rule-action"
            onChange={(e) => {
              const action = oneOf(RULE_ACTIONS, e.target.value);
              if (action !== undefined) set("action", action);
            }}
          >
            {RULE_ACTIONS.map((action) => (
              <option
                key={action}
                value={action}
              >
                {t(ACTION_LABELS[action])}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{t("mode")}</span>
          <select
            data-always-set
            className="input input--md"
            value={form.mode}
            disabled={disabled}
            data-testid="rule-mode"
            onChange={(e) => {
              const mode = oneOf(RULE_MODES, e.target.value);
              if (mode !== undefined) set("mode", mode);
            }}
          >
            {RULE_MODES.map((mode) => (
              <option
                key={mode}
                value={mode}
              >
                {t(MODE_LABELS[mode])}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{t("weight")}</span>
          <input
            className="input input--sm"
            inputMode="decimal"
            value={form.weight}
            disabled={disabled}
            placeholder={form.action === "log" ? "0" : "1"}
            data-testid="rule-weight"
            onChange={(e) => set("weight", e.target.value)}
          />
        </label>
        {form.action === "log" ? null : (
          <>
            <label className="field">
              <span className="field-label">{t("status")}</span>
              <input
                className="input input--sm"
                inputMode="numeric"
                value={form.status}
                disabled={disabled}
                placeholder="403"
                data-testid="rule-status"
                onChange={(e) => set("status", e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">{t("code")}</span>
              <input
                className="input input--md"
                value={form.code}
                disabled={disabled}
                placeholder={
                  form.action === "ban"
                    ? DEFAULT_CODES.ban
                    : DEFAULT_CODES.other
                }
                data-testid="rule-code"
                onChange={(e) => set("code", e.target.value)}
              />
            </label>
          </>
        )}
        {form.action === "ban" ? (
          <>
            <label className="field">
              <span className="field-label">{t("duration")}</span>
              <input
                className="input input--md"
                value={form.duration === "lifted" ? "" : form.duration}
                disabled={disabled || form.duration === "lifted"}
                placeholder={t("durationPlaceholder")}
                data-testid="rule-duration"
                onChange={(e) => set("duration", e.target.value)}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={form.duration === "lifted"}
                disabled={disabled}
                data-testid="rule-until-lifted"
                onChange={(e) =>
                  set("duration", e.target.checked ? "lifted" : "")
                }
              />{" "}
              {t("untilLifted")}
            </label>
          </>
        ) : null}
        <label className="field">
          <span className="field-label">{t("crawlers")}</span>
          <select
            className="input"
            value={form.crawlers}
            disabled={disabled}
            data-testid="rule-crawlers"
            onChange={(e) => {
              const crawlers = oneOf(RULE_CRAWLERS, e.target.value);
              if (crawlers !== undefined) set("crawlers", crawlers);
            }}
          >
            <option value="">{t("crawlersDefault")}</option>
            <option value="apply">{t("crawlersApply")}</option>
            <option value="skip">{t("crawlersSkip")}</option>
          </select>
        </label>
        {canLock ? (
          <label>
            <input
              type="checkbox"
              checked={form.locked}
              disabled={disabled}
              data-testid="rule-locked"
              onChange={(e) => set("locked", e.target.checked)}
            />{" "}
            {t("locked")}
          </label>
        ) : null}
      </div>
      <h2>{t("when")}</h2>
      <MatcherBuilder
        value={form.when}
        disabled={disabled}
        onChange={(when) => set("when", when)}
      />
    </div>
  );
}

/** Props of {@link RuleEditorForm}. */
export interface RuleEditorFormProps {
  /** The rule read, or `null` for a new one. */
  rule: RuleJson | null;
  /** Whether the scope may lock it for the scopes below (global and groups). */
  canLock: boolean;
  /** Read-only. */
  disabled?: boolean;
  /** Saves the rule's JSON; a thrown error's message is shown. */
  onSave: (rule: PolicyRequestRule) => Promise<void>;
  /** Leaves the editor. */
  onCancel: () => void;
}

/** The editor over one rule with **Save** and **Cancel**: the rules screen's adapter. */
export function RuleEditorForm({
  rule,
  canLock,
  disabled = false,
  onSave,
  onCancel,
}: RuleEditorFormProps) {
  const t = useText(RULE_EDITOR_TEXT);
  const [form, setForm] = useState<RuleForm>(() =>
    rule === null ? newRule() : ruleForm(rule),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    const json = ruleJson(form, rule ?? {});
    if ("error" in json) {
      setError(json.error);
      return;
    }
    setBusy(true);
    try {
      await onSave(json.rule);
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message !== ""
          ? failure.message
          : t("notSaved"),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      aria-label={t("formLabel")}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Card title={t("card")}>
        <RuleEditor
          value={form}
          onChange={setForm}
          canLock={canLock}
          disabled={disabled}
        />
      </Card>
      {error === null ? null : (
        <p
          role="alert"
          data-testid="rule-error"
        >
          {error}
        </p>
      )}
      {disabled ? null : (
        <div className="action-bar">
          <div className="action-bar-actions">
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={busy}
              data-testid="rule-save"
            >
              {busy ? t("saving") : t("save")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-testid="rule-cancel"
              onClick={onCancel}
            >
              {t("cancel")}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
