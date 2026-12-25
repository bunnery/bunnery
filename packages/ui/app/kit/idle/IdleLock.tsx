/**
 * The lock screen (plan §9.2): "<App> is locked", who is signed in, the
 * fields the setting asks for, Unlock and "Sign out instead".
 *
 * Only the fields `unlockWith` names appear; each is required and checked
 * as the API checks it (`POST /session/unlock`: a password of 1 to 1,000
 * characters, a code of 6 to 8 digits), with the message next to the field.
 * A wrong try says how many are left, without saying which field was wrong.
 * Both fields are emptied after a wrong try (a code works once).
 */
import type { FormEvent } from "react";
import type { IdleUnlockInput, IdleUnlockWith } from "./types";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/Button";
import { Field } from "../components/Field";
import { TextInput } from "../components/inputs";
import type { ResolvedUiBrand } from "../../../lib/kit/browser/brand.ts";
import { BrandLogo } from "../components/BrandMark";
import type { Text } from "../i18n/context";
import { useFormat, useText } from "../i18n/context";
import { IDLE_TEXT } from "./text";

/** The API's limit on a password's length. */
const PASSWORD_MAX = 1_000;

/** What the API accepts as an authenticator code. */
const CODE_PATTERN = /^\d{6,8}$/;

/** Props of {@link IdleLock}. */
export interface IdleLockProps {
  /** The UI's name, in the title: "Security is locked". */
  appName: string;
  /** The app's brand: its logo above the title. Default: none. */
  brand?: ResolvedUiBrand | null;
  /** The heading, instead of the `kit.idle.lockTitle` message ("<appName> is locked" in English). */
  title?: string;
  /** Who is signed in, under the title; nothing when omitted. */
  who?: string;
  /** What unlocks it. */
  unlockWith: IdleUnlockWith;
  /** Tries left after a wrong one; `null` before one. */
  attemptsLeft: number | null;
  /** Whether an unlock is on its way. */
  unlocking: boolean;
  /** Whether the last unlock could not reach the server. */
  unreachable: boolean;
  /** Whether "Sign out instead" is on its way. */
  signingOut: boolean;
  /** Whether the lock is the page's main content (`<main>`); `false` in a host's page, which has its own. */
  ownsPage: boolean;
  /** Sends what was typed. */
  onUnlock: (input: IdleUnlockInput) => Promise<void>;
  /** "Sign out instead". */
  onSignOut: () => void;
}

/** The problems of each field, `undefined` when it is fine. */
interface Problems {
  /** The password's. */
  password?: string;
  /** The code's. */
  code?: string;
}

/** Checks what was typed against what the API accepts. */
function check(
  unlockWith: IdleUnlockWith,
  password: string,
  code: string,
  t: Text<typeof IDLE_TEXT.messages>,
  number: (value: number) => string,
): Problems {
  const problems: Problems = {};
  if (unlockWith !== "totp") {
    if (password === "") problems.password = t("passwordMissing");
    else if (password.length > PASSWORD_MAX)
      problems.password = t("passwordTooLong", { max: number(PASSWORD_MAX) });
  }
  if (unlockWith !== "password") {
    const trimmed = code.replaceAll(/\s/g, "");
    if (trimmed === "") problems.code = t("codeMissing");
    else if (!CODE_PATTERN.test(trimmed)) problems.code = t("codeFormat");
  }
  return problems;
}

/** The lock screen. */
export function IdleLock({
  appName,
  brand,
  title,
  who,
  unlockWith,
  attemptsLeft,
  unlocking,
  unreachable,
  signingOut,
  ownsPage,
  onUnlock,
  onSignOut,
}: IdleLockProps) {
  const t = useText(IDLE_TEXT);
  const { number } = useFormat();
  const titleId = useId();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [tried, setTried] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const asksPassword = unlockWith !== "totp";
  const asksCode = unlockWith !== "password";
  const problems = tried ? check(unlockWith, password, code, t, number) : {};

  // The first field takes focus as the lock appears.
  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  // A wrong try empties both fields and starts again at the first.
  const [seenAttempts, setSeenAttempts] = useState(attemptsLeft);
  if (attemptsLeft !== seenAttempts) {
    setSeenAttempts(attemptsLeft);
    if (attemptsLeft !== null) {
      setPassword("");
      setCode("");
      setTried(false);
    }
  }
  useEffect(() => {
    if (attemptsLeft !== null) firstRef.current?.focus();
  }, [attemptsLeft]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (unlocking) return;
    setTried(true);
    const found = check(unlockWith, password, code, t, number);
    if (found.password !== undefined || found.code !== undefined) {
      const form = event.currentTarget;
      form.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
      return;
    }
    void onUnlock({
      ...(asksPassword ? { password } : {}),
      ...(asksCode ? { code: code.replaceAll(/\s/g, "") } : {}),
    });
  };

  const failure = unreachable
    ? t("unreachable")
    : attemptsLeft === null
      ? null
      : t("triesLeft", { count: attemptsLeft });

  const body = (
    <div className="idle-card">
      <BrandLogo brand={brand} />
      <svg
        className="idle-lock-icon"
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
        <rect
          x="5"
          y="10.5"
          width="14"
          height="10"
          rx="2"
        />
        <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
      </svg>
      <h1
        id={titleId}
        className="screen-title idle-card-title"
      >
        {title ?? t("lockTitle", { app: appName })}
      </h1>
      {who !== undefined && (
        <p className="idle-card-who">{t("signedInAs", { who })}</p>
      )}
      <p className="idle-card-text">{t("keptAsLeft")}</p>
      <form
        className="idle-lock-form"
        noValidate
        onSubmit={submit}
        aria-describedby={failure === null ? undefined : `${titleId}-failure`}
      >
        {asksPassword && (
          <Field
            label={t("password")}
            required
            error={problems.password}
          >
            <TextInput
              ref={firstRef}
              type="password"
              name="password"
              autoComplete="current-password"
              placeholder={t("passwordPlaceholder")}
              maxLength={PASSWORD_MAX}
              value={password}
              onChange={setPassword}
            />
          </Field>
        )}
        {asksCode && (
          <Field
            label={t("code")}
            required
            error={problems.code}
          >
            <TextInput
              ref={asksPassword ? undefined : firstRef}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={10}
              placeholder="123456"
              value={code}
              onChange={setCode}
            />
          </Field>
        )}
        <p
          id={`${titleId}-failure`}
          role="alert"
          className="idle-problem idle-lock-failure"
          data-testid="idle-lock-failure"
        >
          {failure ?? ""}
        </p>
        <div className="idle-lock-actions">
          <Button
            type="submit"
            variant="primary"
            aria-busy={unlocking || undefined}
            aria-disabled={unlocking || undefined}
            disabled={signingOut}
          >
            {unlocking ? t("unlocking") : t("unlock")}
          </Button>
          <Button
            variant="ghost"
            onClick={onSignOut}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
          >
            {signingOut ? t("signingOut") : t("signOutInstead")}
          </Button>
        </div>
      </form>
    </div>
  );

  return ownsPage ? (
    <main
      className="idle-screen"
      aria-labelledby={titleId}
      data-testid="idle-lock"
    >
      {body}
    </main>
  ) : (
    <section
      className="idle-screen"
      aria-labelledby={titleId}
      data-testid="idle-lock"
    >
      {body}
    </section>
  );
}
