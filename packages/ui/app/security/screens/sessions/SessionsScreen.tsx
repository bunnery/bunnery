/**
 * `/sessions` (idle-timeout plan §9.4): the idle timeout's one setting for
 * the whole control plane — on or off, how long, how long the warning
 * shows, what counts as activity, and whether the end signs out or locks.
 *
 * Read with `GET /session-policy` (`sessions:write`), saved with
 * `PUT /session-policy` at the revision read: every save asks for a
 * step-up; under two-person approvals it waits for a second operator
 * (`202`, shown with a link to the approval); someone else's save since is
 * a `409`, shown with a reload; the API's own refusal (`422`, such as
 * `lock` on a host that cannot check an unlock) is shown with its reason.
 * The checks are the API's (`sessionForm.ts`). A server's ceiling
 * (`maxIdle`) keeps the timeout on and caps it. Without the host's
 * `sessions` hook (`/meta`'s `sessions: false`) the form is read-only and
 * says what the host must add.
 */
import type { ReactNode } from "react";
import type {
  DraftField,
  SessionDraft,
  SessionPolicyView,
} from "./sessionForm";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { Field } from "../../../kit/components/Field";
import { Checkbox, Select, TextInput } from "../../../kit/components/inputs";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ProblemBanner } from "../../components/ProblemBanner";
import { revealOnLeave } from "../../../kit/components/reveal";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n";
import { useIdleTracker } from "../../../kit/idle/context";
import { useIdleWords } from "../../../kit/idle/words";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { useSecurityClient } from "../../context";
import { useMeta } from "../../meta/hooks";
import { Link } from "../../router";
import { withStepUp } from "../../stepUp";
import {
  ACTIVITY_CHOICES,
  checkDraft,
  draftOf,
  isChanged,
  policyOf,
  UNLOCK_CHOICES,
} from "./sessionForm";
import { SESSION_FORM_TEXT, SESSIONS_TEXT } from "./text";
import { readError } from "@bunnery/contract";

/** The screen's query key. */
const SESSION_POLICY_KEY = ["sessionPolicy"] as const;

/** An option or function name in a sentence, as code. */
function codeTag(children: ReactNode): ReactNode {
  return <code>{children}</code>;
}

/** See the module's description. */
export function SessionsScreen() {
  const t = useText(SESSIONS_TEXT);
  const { client } = useSecurityClient();
  const tracker = useIdleTracker();
  const policy = useQuery({
    queryKey: SESSION_POLICY_KEY,
    queryFn: ({ signal }) => dataOf(client.get("/session-policy", { signal })),
  });
  return (
    <div
      className="screen"
      data-testid="sessions"
    >
      <PageHeader
        title={t("title")}
        description={t("description")}
      />
      {policy.isPending ? (
        <SessionsSkeleton />
      ) : policy.isError ? (
        <ErrorView
          error={policy.error}
          title={t("readError")}
          onRetry={() => {
            tracker?.report("read");
            void policy.refetch();
          }}
        />
      ) : (
        <SessionsForm
          // A reload after a conflict, or a save, starts the form again.
          key={policy.data.revision ?? 0}
          view={policy.data}
          onReload={() => {
            tracker?.report("read");
            void policy.refetch();
          }}
        />
      )}
    </div>
  );
}

/** The form's shape while the setting loads. */
function SessionsSkeleton() {
  const t = useText(SESSIONS_TEXT);
  return (
    <div
      ref={revealOnLeave}
      className="card sessions-skeleton"
      data-testid="sessions-skeleton"
      aria-busy="true"
      aria-label={t("loading")}
      role="status"
    >
      <span className="skeleton skeleton-line skeleton-line--wide" />
      <div className="sessions-durations">
        {[0, 1].map((at) => (
          <div
            key={at}
            className="skeleton-field"
          >
            <span className="skeleton skeleton-line" />
            <span className="skeleton skeleton-input" />
          </div>
        ))}
      </div>
      <span className="skeleton skeleton-line" />
      <div className="sessions-activity">
        {ACTIVITY_CHOICES.map((choice) => (
          <span
            key={choice.value}
            className="skeleton skeleton-line"
          />
        ))}
      </div>
    </div>
  );
}

/** The result of the last save, when it did not simply save. */
type Outcome =
  | { kind: "approval"; id: string }
  | { kind: "conflict" }
  | { kind: "error"; error: Error };

/** The form over the read setting. */
function SessionsForm({
  view,
  onReload,
}: {
  view: SessionPolicyView;
  onReload: () => void;
}) {
  const t = useText(SESSIONS_TEXT);
  const formText = useText(SESSION_FORM_TEXT);
  const words = useIdleWords();
  const { client } = useSecurityClient();
  const meta = useMeta();
  const queryClient = useQueryClient();
  const toast = useToast();
  const hooked = meta.sessions === true;
  const [draft, setDraft] = useState<SessionDraft>(() => draftOf(view.policy));
  const [touched, setTouched] = useState<ReadonlySet<DraftField>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const problems = checkDraft(draft, view.maxIdle, words.duration);
  const shown = (field: DraftField) =>
    submitted || touched.has(field) ? problems[field] : undefined;
  const set = (field: DraftField | null, patch: Partial<SessionDraft>) => {
    setDraft((old) => ({ ...old, ...patch }));
    if (field !== null) setTouched((old) => new Set(old).add(field));
  };
  const changed = isChanged(draft, view.policy);
  const ceiling = view.maxIdle;

  const save = async () => {
    setSubmitted(true);
    if (Object.keys(problems).length > 0 || !changed) return;
    setSaving(true);
    setOutcome(null);
    try {
      const result = await withStepUp(async () => {
        const answer = await client.put("/session-policy", {
          body: { policy: policyOf(draft), revision: view.revision },
        });
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        return answer;
      });
      if (result.status === 202) {
        setOutcome({ kind: "approval", id: result.data.id });
      } else {
        queryClient.setQueryData(SESSION_POLICY_KEY, result.data);
        toast.success(t("saved"));
      }
    } catch (error) {
      setOutcome(
        isApiError(error) && error.status === 409
          ? { kind: "conflict" }
          : { kind: "error", error: readError(error) },
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      noValidate
      className="sessions-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {hooked ? null : (
        <div
          className="notice sessions-notice"
          role="note"
          data-testid="sessions-no-hook"
        >
          <p>{t.rich("noHook", { code: codeTag })}</p>
        </div>
      )}
      {outcome?.kind === "approval" ? (
        <div
          className="notice sessions-notice"
          role="status"
          data-testid="sessions-approval"
        >
          <p>
            {t("approval")}{" "}
            <Link to={`/approvals/${encodeURIComponent(outcome.id)}`}>
              {t("seeApproval")}
            </Link>
          </p>
        </div>
      ) : null}
      {outcome?.kind === "conflict" ? (
        <div
          className="notice sessions-notice"
          role="alert"
          data-testid="sessions-conflict"
        >
          <p>{t("conflict")}</p>
          <Button
            size="sm"
            onClick={onReload}
          >
            {t("reload")}
          </Button>
        </div>
      ) : null}
      {outcome?.kind === "error" ? (
        <ProblemBanner
          error={outcome.error}
          title={t("saveError")}
          onDismiss={() => setOutcome(null)}
        />
      ) : null}

      <Card title={t("card")}>
        <div className="sessions-body">
          <Checkbox
            data-testid="sessions-enabled"
            label={t("enabled")}
            hint={
              ceiling === null
                ? t("enabledHint")
                : t("enabledCeiling", { ceiling })
            }
            disabled={!hooked || (ceiling !== null && draft.enabled)}
            checked={draft.enabled}
            onChange={(checked) => set("enabled", { enabled: checked })}
          />
          {shown("enabled") === undefined ? null : (
            <p
              className="field-error"
              role="alert"
            >
              {shown("enabled")}
            </p>
          )}

          <div className="sessions-durations">
            <Field
              label={t("after")}
              required
              hint={
                ceiling === null
                  ? t("afterHint")
                  : t("afterCeiling", { ceiling })
              }
              error={shown("timeout")}
            >
              <TextInput
                className="input--sm"
                data-testid="sessions-timeout"
                placeholder={t("afterPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                maxLength={20}
                disabled={!hooked}
                value={draft.timeout}
                onChange={(value) => set("timeout", { timeout: value })}
                onBlur={() => setTouched((old) => new Set(old).add("timeout"))}
              />
            </Field>
            <Field
              label={t("warn")}
              required
              hint={t("warnHint")}
              error={shown("warnBefore")}
            >
              <TextInput
                className="input--sm"
                data-testid="sessions-warn"
                placeholder={t("warnPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                maxLength={20}
                disabled={!hooked}
                value={draft.warnBefore}
                onChange={(value) => set("warnBefore", { warnBefore: value })}
                onBlur={() =>
                  setTouched((old) => new Set(old).add("warnBefore"))
                }
              />
            </Field>
          </div>

          <fieldset
            className="sessions-fieldset"
            data-testid="sessions-activity"
            aria-describedby={
              shown("activity") === undefined
                ? undefined
                : "sessions-activity-error"
            }
          >
            <legend>{t("activity")}</legend>
            <p className="field-hint sessions-legend-hint">
              {t("activityHint")}
            </p>
            <div className="sessions-activity">
              {ACTIVITY_CHOICES.map((choice) => (
                <Checkbox
                  key={choice.value}
                  data-testid={`sessions-activity-${choice.value}`}
                  label={formText(choice.label)}
                  hint={formText(choice.hint)}
                  disabled={!hooked}
                  checked={draft.activity.includes(choice.value)}
                  onChange={(checked) =>
                    set("activity", {
                      activity: checked
                        ? [...draft.activity, choice.value]
                        : draft.activity.filter(
                            (kind) => kind !== choice.value,
                          ),
                    })
                  }
                />
              ))}
            </div>
            {shown("activity") === undefined ? null : (
              <p
                id="sessions-activity-error"
                className="field-error"
                role="alert"
              >
                {shown("activity")}
              </p>
            )}
          </fieldset>

          <fieldset
            className="sessions-fieldset"
            data-testid="sessions-on-expire"
          >
            <legend>{t("onExpire")}</legend>
            <div className="sessions-choices">
              {(
                [
                  { value: "logout", label: "logout", hint: "logoutHint" },
                  { value: "lock", label: "lock", hint: "lockHint" },
                ] as const
              ).map((choice) => (
                <div
                  key={choice.value}
                  className="checkbox sessions-radio"
                >
                  <input
                    type="radio"
                    id={`sessions-on-expire-${choice.value}`}
                    name="sessions-on-expire"
                    data-testid={`sessions-on-expire-${choice.value}`}
                    value={choice.value}
                    disabled={!hooked}
                    checked={draft.onExpire === choice.value}
                    aria-describedby={`sessions-on-expire-${choice.value}-hint`}
                    onChange={() => set(null, { onExpire: choice.value })}
                  />
                  <label htmlFor={`sessions-on-expire-${choice.value}`}>
                    {t(choice.label)}
                  </label>
                  <p
                    id={`sessions-on-expire-${choice.value}-hint`}
                    className="field-hint checkbox-hint"
                  >
                    {t(choice.hint)}
                  </p>
                </div>
              ))}
            </div>
            {draft.onExpire === "lock" ? (
              <Field
                label={t("unlockWith")}
                className="sessions-unlock"
                hint={t("unlockHint")}
              >
                <Select
                  alwaysSet
                  className="input--md"
                  data-testid="sessions-unlock-with"
                  disabled={!hooked}
                  options={UNLOCK_CHOICES.map((choice) => ({
                    value: choice.value,
                    label: formText(choice.label),
                  }))}
                  value={draft.unlockWith}
                  onChange={(value) => set(null, { unlockWith: value })}
                />
              </Field>
            ) : null}
          </fieldset>
        </div>
      </Card>

      {hooked ? (
        <div className="action-bar">
          <p
            className="muted"
            data-testid="sessions-state"
          >
            {changed ? t("changed") : t("unchanged")} {t("stepUp")}
          </p>
          <div className="action-bar-actions">
            {changed ? (
              <Button
                variant="secondary"
                data-testid="sessions-discard"
                disabled={saving}
                onClick={() => {
                  setDraft(draftOf(view.policy));
                  setTouched(new Set());
                  setSubmitted(false);
                }}
              >
                {t("discard")}
              </Button>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              data-testid="sessions-save"
              disabled={saving || !changed}
            >
              {saving ? t("saving") : t("save")}
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}
