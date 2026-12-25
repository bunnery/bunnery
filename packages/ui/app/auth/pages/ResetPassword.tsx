/**
 * Set a new password, from the link better-auth e-mailed: it lands here
 * with `?token=`, or with `?error=INVALID_TOKEN` when the link was used or
 * has expired. Once set, the person signs in with it.
 */
import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { useText } from "../../kit/i18n/context";
import { Field } from "../../kit/components/Field";
import { PasswordInput } from "../../kit/components/PasswordInput";
import { useSearchParams } from "../../kit/routing";
import { useAuth } from "../context";
import { problemSentence } from "../errors";
import { useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { useRequest, useWait } from "../request";
import { focusFirstWrong, passwordLength } from "../form-helpers";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { errorText } from "../text/errors";
import { fieldText } from "../text/fields";
import { resetText } from "../text/pages";

/** See the module comment. */
export function ResetPassword() {
  const { config, api } = useAuth();
  const flow = useFlow();
  const params = useSearchParams();
  const t = useText(resetText);
  const f = useText(fieldText);
  const e = useText(errorText);
  const token = params.get("token");
  const linkError = params.get("error");
  const { minLength, maxLength } = config.description.password;
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const reset = useRequest((signal, newPassword: string, value: string) =>
    api.post("/reset-password", {
      body: { newPassword, token: value },
      signal,
    }),
  );
  const wait = useWait(reset.problem);

  const askAgain = (
    <Link
      to={flow.withReturn("/forgot-password")}
      className="btn btn-primary auth-submit"
    >
      {t("askAgain")}
    </Link>
  );

  if (done) {
    return (
      <Page
        title={t("title")}
        intro={t("done")}
      >
        <Link
          to={flow.withReturn("/sign-in")}
          className="btn btn-primary auth-submit"
        >
          {t("signIn")}
        </Link>
      </Page>
    );
  }
  if (token === null || token === "" || linkError !== null) {
    const intro =
      linkError === "INVALID_TOKEN" || linkError === "TOKEN_EXPIRED"
        ? problemSentence(e, {
            key: linkError,
            code: linkError,
            status: 400,
            retryAfter: null,
            fields: [],
            message: null,
          })
        : t("noToken");
    return (
      <Page
        title={t("title")}
        intro={intro}
      >
        {askAgain}
      </Page>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (password === "") next.password = f("passwordRequired");
    else if (passwordLength(password) < minLength)
      next.password = f("passwordTooShort", { min: minLength });
    else if (passwordLength(password) > maxLength)
      next.password = f("passwordTooLong", { max: maxLength });
    if (confirm === "") next.confirm = f("confirmRequired");
    else if (confirm !== password) next.confirm = f("confirmMismatch");
    setWrong(next);
    if (Object.keys(next).length > 0) {
      focusFirstWrong(form.current, Object.keys(next));
      return;
    }
    const answer = await reset.send(password, token);
    if (answer !== undefined) setDone(true);
  };

  const expired =
    reset.problem?.key === "INVALID_TOKEN" ||
    reset.problem?.key === "TOKEN_EXPIRED";

  return (
    <Page title={t("title")}>
      <FormAlert problem={reset.problem} />
      {expired ? (
        askAgain
      ) : (
        <form
          ref={form}
          noValidate
          onSubmit={onSubmit}
        >
          <Field
            label={f("newPasswordLabel")}
            hint={f("newPasswordHint", { min: minLength })}
            error={wrong.password}
            required
          >
            <PasswordInput
              name="password"
              autoComplete="new-password"
              placeholder={f("newPasswordPlaceholder", { min: minLength })}
              maxLength={maxLength}
              value={password}
              disabled={reset.busy}
              onChange={setPassword}
            />
          </Field>
          <Field
            label={f("confirmLabel")}
            error={wrong.confirm}
            required
          >
            <PasswordInput
              name="confirm"
              autoComplete="new-password"
              placeholder={f("confirmPlaceholder")}
              maxLength={maxLength}
              value={confirm}
              disabled={reset.busy}
              onChange={setConfirm}
            />
          </Field>
          <SubmitButton
            busy={reset.busy}
            wait={wait}
          >
            {t("submit")}
          </SubmitButton>
        </form>
      )}
    </Page>
  );
}
