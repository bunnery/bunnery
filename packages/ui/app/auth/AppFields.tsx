/**
 * The app's own fields (its `additionalFields`, as `describeAuth()` read
 * them, with `authUi()`'s `fields` presentation on top): one control per
 * field type, its label, placeholder and help, and its value kept in the
 * type the server takes.
 */
import type { AuthFieldValue } from "../../lib/auth/browser/description";
import type { ShownField } from "./fields";
import { Field } from "../kit/components/Field";
import {
  Checkbox,
  NumberInput,
  Select,
  TextInput,
} from "../kit/components/inputs";
import { useText } from "../kit/i18n/context";
import { fieldText } from "./text/fields";

/** The keyboards a field may ask for (`inputmode`). */
const INPUT_MODES = [
  "text",
  "email",
  "url",
  "tel",
  "numeric",
  "decimal",
] as const;

/** Whether `mode` is one of {@link INPUT_MODES}. */
function isInputMode(mode: string): mode is (typeof INPUT_MODES)[number] {
  return INPUT_MODES.some((known) => known === mode);
}

/** Props of {@link AppFieldInput}. */
export interface AppFieldInputProps {
  /** The field. */
  field: ShownField;
  /** Its value. */
  value: AuthFieldValue | undefined;
  /** Called with the new value. */
  onChange: (value: AuthFieldValue | undefined) => void;
  /** Its problem, or `undefined`. */
  error: string | undefined;
  /** Whether the form is sending. */
  disabled: boolean;
}

/** One of the app's fields; see the module comment. */
export function AppFieldInput({
  field,
  value,
  onChange,
  error,
  disabled,
}: AppFieldInputProps) {
  const t = useText(fieldText);
  if (field.type === "boolean") {
    return (
      <div className="field">
        <Checkbox
          id={`field-${field.name}`}
          label={field.label}
          hint={error ?? field.help ?? undefined}
          checked={value === true}
          disabled={disabled}
          onChange={(checked) => onChange(checked)}
        />
      </div>
    );
  }
  if (field.type === "multiselect" && field.options !== null) {
    const chosen: readonly string[] = typeof value === "object" ? value : [];
    return (
      <fieldset
        className="field auth-choices"
        aria-describedby={
          error === undefined ? undefined : `field-${field.name}-error`
        }
        aria-invalid={error === undefined ? undefined : true}
      >
        <legend className="field-label">{field.label}</legend>
        {field.help !== null && <p className="field-hint">{field.help}</p>}
        {field.options.map((option) => (
          <Checkbox
            key={option.value}
            label={option.label}
            checked={chosen.includes(option.value)}
            disabled={disabled}
            onChange={(checked) =>
              onChange(
                checked
                  ? [...chosen, option.value]
                  : chosen.filter((item) => item !== option.value),
              )
            }
          />
        ))}
        {error !== undefined && (
          <p
            id={`field-${field.name}-error`}
            className="field-error"
          >
            {error}
          </p>
        )}
      </fieldset>
    );
  }
  if (field.type === "textarea" || field.type === "date") {
    return (
      <Field
        id={`field-${field.name}`}
        label={field.label}
        hint={field.help ?? undefined}
        error={error}
        required={field.required}
      >
        {(control) =>
          field.type === "textarea" ? (
            <textarea
              {...control}
              className="input"
              name={field.name}
              placeholder={field.shownPlaceholder}
              value={typeof value === "string" ? value : ""}
              onChange={(event) => onChange(event.target.value)}
              disabled={disabled}
              rows={3}
            />
          ) : (
            <input
              {...control}
              className="input"
              type="date"
              name={field.name}
              placeholder={field.shownPlaceholder}
              value={typeof value === "string" ? value : ""}
              onChange={(event) => onChange(event.target.value)}
              disabled={disabled}
              {...(typeof field.min === "string" ? { min: field.min } : {})}
              {...(typeof field.max === "string" ? { max: field.max } : {})}
            />
          )
        }
      </Field>
    );
  }
  return (
    <Field
      id={`field-${field.name}`}
      label={field.label}
      hint={field.help ?? undefined}
      error={error}
      required={field.required}
    >
      {field.type === "integer" || field.type === "number" ? (
        <NumberInput
          name={field.name}
          placeholder={field.shownPlaceholder}
          value={typeof value === "number" ? value : undefined}
          onChange={(next) => onChange(next)}
          step={
            field.type === "integer" ? (field.step ?? 1) : (field.step ?? "any")
          }
          disabled={disabled}
          inputMode={field.type === "integer" ? "numeric" : "decimal"}
        />
      ) : field.type === "select" && field.options !== null ? (
        <Select
          name={field.name}
          placeholder={t("choose")}
          options={field.options.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
          value={typeof value === "string" ? value : ""}
          onChange={(next) => onChange(next === "" ? undefined : next)}
          disabled={disabled}
        />
      ) : (
        <TextInput
          name={field.name}
          type={
            field.type === "email" ||
            field.type === "url" ||
            field.type === "tel"
              ? field.type
              : "text"
          }
          placeholder={field.shownPlaceholder}
          value={typeof value === "string" ? value : ""}
          onChange={(next) => onChange(next)}
          disabled={disabled}
          autoComplete={field.autocomplete ?? "off"}
          {...(field.inputMode !== null && isInputMode(field.inputMode)
            ? { inputMode: field.inputMode }
            : {})}
        />
      )}
    </Field>
  );
}
