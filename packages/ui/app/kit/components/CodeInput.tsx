/**
 * `CodeInput`: a one-time code (an authenticator's, an e-mailed or texted
 * one) typed into ONE `<input inputmode="numeric" autocomplete="one-time-code">`,
 * drawn as a row of cells. One real field means a texted code's autofill,
 * a password manager and a paste all work, and a screen reader hears one
 * field with its label; the cells are a drawing over it (`aria-hidden`).
 *
 * The cells follow the field: a typed digit settles into its cell, the next
 * cell is marked while the field has focus, and a new `error` shakes the row
 * once. Under reduced motion neither moves (the kit's base styles).
 */
import type {
  ChangeEvent,
  ClipboardEvent,
  CSSProperties,
  InputHTMLAttributes,
} from "react";
import { useEffect, useRef, useState } from "react";
import { cx } from "./classNames";
import { joinIds, useField } from "./fieldContext";

/** What the field passes through to the `<input>`. */
type PassThrough = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  | "value"
  | "defaultValue"
  | "onChange"
  | "type"
  | "inputMode"
  | "autoComplete"
  | "maxLength"
  | "pattern"
  | "placeholder"
>;

/** Props of {@link CodeInput}. */
export interface CodeInputProps<TError> extends PassThrough {
  /** The digits typed so far. */
  value: string;
  /** Called with the digits on each edit (anything else typed or pasted is dropped). */
  onChange: (value: string) => void;
  /** Called once all `length` digits are in, e.g. to send the code. */
  onComplete?: (value: string) => void;
  /** How many digits the code has. Default: 6. */
  length?: number;
  /**
   * An example code, for assistive technology and the placeholder rule
   * (`"123456"`). The cells draw no placeholder. Default: the digits 1 to 9
   * then 0, to `length`.
   */
  placeholder?: string;
  /**
   * The current error, as the enclosing field shows it. A new one (any
   * change to a truthy value) shakes the cells once.
   */
  error?: TError;
}

/** The example `CodeInput` gives without a placeholder: `"123456"` for six. */
function examplePlaceholder(length: number): string {
  let digits = "";
  for (let index = 0; index < length; index++)
    digits += String((index + 1) % 10);
  return digits;
}

/** The digits of `text`, at most `length` of them. */
function digitsOf(text: string, length: number): string {
  return text.replaceAll(/\D/g, "").slice(0, length);
}

/** A one-time code field drawn as cells; see the module comment. */
export function CodeInput<TError>({
  value,
  onChange,
  onComplete,
  length = 6,
  placeholder,
  error,
  className,
  onFocus,
  onBlur,
  onPaste,
  ...rest
}: CodeInputProps<TError>) {
  const field = useField();
  const [focused, setFocused] = useState(false);
  const [shake, setShake] = useState(0);
  const lastError = useRef(error);
  const completed = useRef<string | null>(null);

  // A new error shakes the row once: the counter re-keys the animation.
  useEffect(() => {
    if (error && error !== lastError.current) setShake((count) => count + 1);
    lastError.current = error;
  }, [error]);

  const digits = digitsOf(value, length);
  useEffect(() => {
    if (digits.length === length && completed.current !== digits) {
      completed.current = digits;
      onComplete?.(digits);
    } else if (digits.length < length) {
      completed.current = null;
    }
  }, [digits, length, onComplete]);

  const set = (text: string) => onChange(digitsOf(text, length));
  const active = focused ? Math.min(digits.length, length - 1) : -1;
  const cells: number[] = [];
  for (let index = 0; index < length; index++) cells.push(index);

  // The cells' count, as the stylesheet's custom property.
  const cellsStyle: CSSProperties & { "--code-length": number } = {
    "--code-length": length,
  };

  return (
    <div
      className={cx("code-input", className)}
      data-shake={shake > 0 ? shake % 2 : undefined}
      style={cellsStyle}
    >
      <input
        {...rest}
        id={rest.id ?? field?.id}
        aria-describedby={joinIds(
          field?.["aria-describedby"],
          rest["aria-describedby"],
        )}
        aria-invalid={rest["aria-invalid"] ?? field?.["aria-invalid"]}
        required={rest.required ?? field?.required}
        className="code-input-field"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern={`\\d{${length}}`}
        maxLength={length}
        placeholder={placeholder ?? examplePlaceholder(length)}
        spellCheck={false}
        value={digits}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          set(event.target.value)
        }
        onPaste={(event: ClipboardEvent<HTMLInputElement>) => {
          onPaste?.(event);
          if (event.defaultPrevented) return;
          // A pasted "123 456" or "Your code: 123456" keeps its digits.
          event.preventDefault();
          set(event.clipboardData.getData("text"));
        }}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
      />
      <div
        className="code-input-cells"
        aria-hidden="true"
      >
        {cells.map((index) => {
          const digit = digits.charAt(index);
          return (
            <span
              key={digit === "" ? `empty-${index}` : `${index}-${digit}`}
              className="code-input-cell"
              data-filled={digit === "" ? undefined : ""}
              data-active={index === active ? "" : undefined}
            >
              {digit}
            </span>
          );
        })}
      </div>
    </div>
  );
}
