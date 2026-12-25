import type { FormEvent, ReactNode } from "react";
import type { RunnerConfigBody, RunnerConfigDto } from "../../../api/types";
import type { ConfigForm } from "./config";
import type { RunnerDialogProps } from "./TriggerDialog";
import { useId, useState } from "react";
import { configureRunner, resetRunnerConfig } from "../../../api/runnerActions";
import { runnerInvalidations } from "../../../api/runners";
import { Button } from "../../../../kit/components/Button";
import { Dialog } from "../../../../kit/components/Dialog";
import { Field } from "../../../../kit/components/Field";
import { NumberInput, Select } from "../../../../kit/components/inputs";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { RelativeTime } from "../../../components/RelativeTime";
import { useText } from "../../../../kit/i18n";
import { useApiClient } from "../../../context";
import { useApiMutation } from "../../../hooks/useApiMutation";
import {
  availableModes,
  codeValue,
  CONCURRENCY_BOUNDS,
  configBody,
  configWarnings,
  describeRefused,
  executionModeLabel,
  formFromConfig,
  hasConfigChanges,
  pendingAdoption,
  RUN_MODES,
  SCHEDULE_SCOPE_LABELS,
  SCHEDULE_SCOPES,
  unavailableModes,
  validateConfigForm,
} from "./config";
import { explained } from "./explain";
import { RUNNER_CONFIG_TEXT } from "./text";

/** Renders a message's `<code>` tag. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** Props of {@link ConfigEditorDialog}. */
export interface ConfigEditorDialogProps extends RunnerDialogProps {
  /**
   * The runner's configuration, as `GET /runners/:runner` returned it. It is
   * required rather than read off the runner: the Settings… button is offered
   * only for a runner that carries one, so there is nothing to invent here.
   */
  config: RunnerConfigDto;
}

/**
 * `PUT` / `DELETE /runners/:runner/config`: the runner's execution mode and
 * its overlap settings, with what its own code asked for beside them.
 *
 * Saving sends a **merge patch** of what changed, so an untouched setting is
 * never restated; "Use the code default" marks one setting to be cleared on
 * save (`null`), and "Reset to code defaults" is the `DELETE`, which drops
 * every override at once.
 */
export function ConfigEditorDialog({
  runner,
  config,
  onClose,
}: ConfigEditorDialogProps) {
  const t = useText(RUNNER_CONFIG_TEXT);
  const api = useApiClient();
  const formId = useId();
  const [form, setForm] = useState<ConfigForm>(() => formFromConfig(config));
  const patch = (next: Partial<ConfigForm>) =>
    setForm((current) => ({ ...current, ...next }));

  const save = useApiMutation({
    mutationFn: (body: RunnerConfigBody) =>
      configureRunner(api, runner.id, body),
    successMessage: (result) =>
      t(pendingAdoption(result) === null ? "saved" : "savedPending", {
        runner: runner.id,
      }),
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
    onSuccess: () => onClose(),
  });
  const reset = useApiMutation({
    mutationFn: () => resetRunnerConfig(api, runner.id),
    successMessage: () => t("resetDone", { runner: runner.id }),
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
    onSuccess: () => onClose(),
  });

  const pending = save.isPending || reset.isPending;
  const errors = validateConfigForm(form);
  const warnings = configWarnings(form, config);
  const body = configBody(form, config);
  const changed = hasConfigChanges(form, config);
  const adoption = pendingAdoption(config);
  const modes = availableModes(config);
  const missingModes = unavailableModes(config);
  const codeMode = codeValue(config, "executionMode");
  const codeRunMode = codeValue(config, "runMode");
  const codeCap = codeValue(config, "maxConcurrency");
  const codeScope = codeValue(config, "scheduleScope");
  const scopeOptions = SCHEDULE_SCOPES.map((scope) => ({
    value: scope,
    label: t(SCHEDULE_SCOPE_LABELS[scope]),
  }));
  const failure = save.error ?? reset.error;
  const refusal = config.error;
  const refused = describeRefused(config);
  const refusedAt =
    refusal === undefined ? null : <RelativeTime value={refusal.at} />;
  // The mode in force can be one the code no longer permits; keep it
  // selectable so the picker never silently shows a different runner. A mode
  // this build has no label for (a newer server's) has an undefined label at
  // runtime, and `Select` shows such an option by its value: raw, not blank.
  const modeOptions = (
    modes.includes(form.executionMode) ? modes : [form.executionMode, ...modes]
  ).map((mode) => ({ value: mode, label: executionModeLabel(mode) }));
  const runModeOptions = RUN_MODES.map((mode) => ({
    value: mode.value,
    label: t(mode.label),
  }));

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (Object.keys(errors).length > 0 || !changed) {
      return;
    }
    save.mutate(body);
  };

  const close = () => {
    if (!pending) {
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={close}
      title={t.rich("title", {
        runner: runner.id,
        code: codeTag,
      })}
      description={t("description")}
      size="md"
      closeOnEscape={!pending}
      closeOnBackdrop={!pending}
      footer={
        <>
          {config.overridden.length > 0 && (
            <Button
              variant="danger"
              onClick={() => reset.mutate()}
              disabled={pending}
              aria-busy={reset.isPending || undefined}
            >
              {reset.isPending ? t("resetting") : t("reset")}
            </Button>
          )}
          <Button
            onClick={close}
            disabled={pending}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            disabled={pending || !changed}
            aria-busy={save.isPending || undefined}
          >
            {save.isPending ? t("saving") : t("save")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="runner-form"
        onSubmit={onSubmit}
        noValidate
      >
        {adoption !== null && (
          <p
            className="runner-note runner-note-pending"
            role="status"
            data-testid="config-pending"
          >
            {t("pending", {
              seq: String(adoption.seq),
              applied: String(adoption.applied),
            })}
          </p>
        )}
        {refusal !== undefined && (
          <p
            className="runner-note runner-note-refused"
            role="note"
            data-testid="config-refused"
          >
            {refused === null
              ? t.rich("refusedAllAt", {
                  message: refusal.message,
                  time: () => refusedAt,
                })
              : t.rich("refusedKeysAt", {
                  keys: refused,
                  message: refusal.message,
                  time: () => refusedAt,
                })}
          </p>
        )}

        <Field
          label={t("keyExecutionMode")}
          hint={
            codeMode === null
              ? t("executionModeHint")
              : t("executionModeHintCode", { mode: codeMode })
          }
          error={save.fieldErrors.executionMode}
        >
          <Select
            alwaysSet
            options={modeOptions}
            value={form.executionMode}
            onChange={(executionMode) =>
              patch({ executionMode, executionModeOverridden: true })
            }
            disabled={pending}
          />
        </Field>
        <ConfigSource
          testId="execution-mode"
          overridden={form.executionModeOverridden}
          label={t("keyExecutionMode")}
          canReset={config.code !== undefined}
          disabled={pending}
          onReset={() =>
            patch({
              executionModeOverridden: false,
              executionMode: config.code?.executionMode ?? form.executionMode,
            })
          }
        />
        {missingModes.length > 0 && (
          <p
            className="runner-note"
            role="note"
            data-testid="config-modes-limited"
          >
            {t.rich("modesLimited", {
              count: missingModes.length,
              missing: missingModes.join(", "),
              allowed: modes.join(", "),
              code: codeTag,
            })}
          </p>
        )}

        <Field
          label={t("keyRunMode")}
          hint={
            codeRunMode === null
              ? t("runModeHint")
              : t("runModeHintCode", { mode: codeRunMode })
          }
          error={save.fieldErrors["concurrency.runMode"]}
        >
          <Select
            alwaysSet
            options={runModeOptions}
            value={form.runMode}
            onChange={(runMode) =>
              patch({ runMode, concurrencyOverridden: true })
            }
            disabled={pending}
          />
        </Field>

        <Field
          label={t("keyMaxConcurrency")}
          hint={
            form.runMode === "single"
              ? t("capHintSingle")
              : codeCap === null
                ? t("capHint", {
                    min: String(CONCURRENCY_BOUNDS.min),
                    max: String(CONCURRENCY_BOUNDS.max),
                  })
                : t("capHintCode", {
                    min: String(CONCURRENCY_BOUNDS.min),
                    max: String(CONCURRENCY_BOUNDS.max),
                    cap: codeCap,
                  })
          }
          error={
            errors.maxConcurrency ??
            save.fieldErrors["concurrency.maxConcurrency"]
          }
        >
          <NumberInput
            value={form.maxConcurrency}
            onChange={(maxConcurrency) =>
              patch({ maxConcurrency, concurrencyOverridden: true })
            }
            min={CONCURRENCY_BOUNDS.min}
            max={CONCURRENCY_BOUNDS.max}
            placeholder={t("capPlaceholder")}
            disabled={pending || form.runMode === "single"}
          />
        </Field>
        <ConfigSource
          testId="concurrency"
          overridden={form.concurrencyOverridden}
          label={t("concurrency")}
          canReset={config.code !== undefined}
          disabled={pending}
          onReset={() =>
            patch({
              concurrencyOverridden: false,
              runMode: config.code?.runMode ?? form.runMode,
              maxConcurrency:
                config.code?.maxConcurrency ?? form.maxConcurrency,
            })
          }
        />

        <Field
          label={t("keyScheduleScope")}
          hint={
            codeScope === null
              ? t("scopeHint")
              : t("scopeHintCode", { scope: codeScope })
          }
          error={save.fieldErrors.scheduleScope}
        >
          <Select
            alwaysSet
            options={scopeOptions}
            value={form.scheduleScope}
            onChange={(scheduleScope) =>
              patch({ scheduleScope, scheduleScopeOverridden: true })
            }
            disabled={pending}
          />
        </Field>
        <ConfigSource
          testId="schedule-scope"
          overridden={form.scheduleScopeOverridden}
          label={t("keyScheduleScope")}
          canReset={config.code !== undefined}
          disabled={pending}
          onReset={() =>
            patch({
              scheduleScopeOverridden: false,
              scheduleScope: config.code?.scheduleScope ?? form.scheduleScope,
            })
          }
        />

        {warnings.map((warning) => (
          <p
            key={warning.id}
            className="runner-note runner-note-pending"
            role="note"
            data-testid={`config-warning-${warning.id}`}
          >
            {warning.message}
          </p>
        ))}

        {failure !== null && (
          <ProblemBanner error={explained(failure, "configure")} />
        )}
      </form>
    </Dialog>
  );
}

/** Props of {@link ConfigSource}. */
interface ConfigSourceProps {
  /** The `data-testid` suffix, e.g. `execution-mode`. */
  testId: string;
  /** Whether the setting is an override rather than the code's. */
  overridden: boolean;
  /** What the sentence calls the setting, e.g. "Execution mode". */
  label: string;
  /** Whether the code's own value is known, so it can be gone back to. */
  canReset: boolean;
  /** Whether the reset button is unavailable (a write is in flight). */
  disabled: boolean;
  /** Drops the override, back to the code's value. */
  onReset: () => void;
}

/** Says where one setting's value comes from, with a way back to the code's. */
function ConfigSource({
  testId,
  overridden,
  label,
  canReset,
  disabled,
  onReset,
}: ConfigSourceProps) {
  const t = useText(RUNNER_CONFIG_TEXT);
  return (
    <p
      className="config-source"
      data-testid={`config-source-${testId}`}
    >
      <span>
        {overridden
          ? t("sourceOverridden", { label })
          : t("sourceCode", { label })}
      </span>
      {overridden && canReset && (
        <Button
          size="sm"
          onClick={onReset}
          disabled={disabled}
        >
          {t("useCodeDefault")}
        </Button>
      )}
    </p>
  );
}
