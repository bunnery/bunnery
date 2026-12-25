/**
 * `PasswordInput`: a password field with a **Show** button that reveals
 * what was typed (and **Hide** to cover it again), for a person typing on a
 * phone. The button is outside the field's tab order only in the sense that
 * it follows it; it names what it does, and says whether the password shows.
 */
import type { InputHTMLAttributes } from "react";
import { useState } from "react";
import { useText } from "../i18n/context";
import { passwordText } from "./text";
import { cx } from "./classNames";
import { joinIds, useField } from "./fieldContext";

/** What the field passes through to the `<input>`. */
type PassThrough = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "onChange" | "type" | "placeholder"
>;

/** Props of {@link PasswordInput}. */
export interface PasswordInputProps extends PassThrough {
  /** The password. */
  value: string;
  /** Called with the new text on each edit. */
  onChange: (value: string) => void;
  /** An example of the expected shape (a password manager or the rule, never a real password). */
  placeholder: string;
  /**
   * `"current-password"` to sign in, `"new-password"` to choose one, so a
   * password manager fills or suggests. Default: `"current-password"`.
   */
  autoComplete?: "current-password" | "new-password";
}

/** See the module comment. */
export function PasswordInput({
  value,
  onChange,
  autoComplete = "current-password",
  placeholder,
  className,
  ...rest
}: PasswordInputProps) {
  const field = useField();
  const t = useText(passwordText);
  const [shown, setShown] = useState(false);
  return (
    <div className={cx("password-input", className)}>
      <input
        {...rest}
        id={rest.id ?? field?.id}
        aria-describedby={joinIds(
          field?.["aria-describedby"],
          rest["aria-describedby"],
        )}
        aria-invalid={rest["aria-invalid"] ?? field?.["aria-invalid"]}
        required={rest.required ?? field?.required}
        className="input password-input-field"
        type={shown ? "text" : "password"}
        autoComplete={autoComplete}
        placeholder={placeholder}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <button
        type="button"
        className="password-input-toggle"
        aria-label={shown ? t("hideLabel") : t("showLabel")}
        aria-pressed={shown}
        disabled={rest.disabled}
        onClick={() => setShown((now) => !now)}
      >
        {shown ? t("hide") : t("show")}
      </button>
    </div>
  );
}
