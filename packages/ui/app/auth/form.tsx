/**
 * What the pages' forms show: the form-level problem in a live region
 * ({@link FormAlert}), and the submit button that says it is working and,
 * after a limit, counts down to when it may be pressed again
 * ({@link SubmitButton}).
 */
import type { ReactNode } from "react";
import type { AuthProblem } from "./errors";
import { use } from "react";
import { Button } from "../kit/components/Button";
import { useText } from "../kit/i18n/context";
import { CaptchaSlot } from "./captcha/CaptchaSlot";
import { AuthContext } from "./context";
import { problemSentence } from "./errors";
import { errorText } from "./text/errors";
import { formText } from "./text/form";

/** Props of {@link FormAlert}. */
export interface FormAlertProps {
  /** The problem to say, or `null` for nothing. */
  problem: AuthProblem | null;
  /** Something to offer after the sentence (a link, a button). */
  children?: ReactNode;
  /** The page's own sentence, said when there is no problem (a passkey prompt closed). */
  message?: ReactNode;
}

/** A form-level problem, in a live region so it is read out as it arrives. */
export function FormAlert({ problem, children, message }: FormAlertProps) {
  const t = useText(errorText);
  if (problem === null)
    return (
      <div
        role="alert"
        className="auth-alert-slot"
      >
        {message !== undefined && message !== null && message !== false && (
          <div className="auth-alert">{message}</div>
        )}
      </div>
    );
  return (
    <div
      role="alert"
      className="auth-alert-slot"
    >
      <div className="auth-alert">
        {problemSentence(t, problem)}
        {children !== undefined && <> {children}</>}
      </div>
    </div>
  );
}

/** Props of {@link SubmitButton}. */
export interface SubmitButtonProps {
  /** What it does ("Sign in"). */
  children: ReactNode;
  /** Whether the request is out. */
  busy: boolean;
  /** Seconds to wait before it may be pressed again (a limit's). Default `0`. */
  wait?: number;
}

/** The form's submit button, as the module comment says. */
export function SubmitButton({ children, busy, wait = 0 }: SubmitButtonProps) {
  const t = useText(formText);
  const captcha = use(AuthContext)?.captcha;
  return (
    <>
      {captcha !== undefined &&
        (captcha.captcha !== null || captcha.widgets !== undefined) && (
          <CaptchaSlot gate={captcha} />
        )}
      <Button
        type="submit"
        variant="primary"
        className="auth-submit"
        disabled={busy || wait > 0}
        aria-busy={busy || undefined}
      >
        {busy
          ? t("working")
          : wait > 0
            ? t("wait", { seconds: wait })
            : children}
      </Button>
    </>
  );
}
