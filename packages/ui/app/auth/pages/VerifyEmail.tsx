/**
 * Where better-auth's confirmation link lands: confirmed (go on to where
 * the person was going), or `?error=` (the link was used or has expired:
 * ask for a new one here).
 */
import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { Button } from "../../kit/components/Button";
import { Field } from "../../kit/components/Field";
import { TextInput } from "../../kit/components/inputs";
import { useText } from "../../kit/i18n/context";
import { useNavigate, useSearchParams } from "../../kit/routing";
import { useAuth } from "../context";
import { problemOf, problemSentence } from "../errors";
import { leaveFor, useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { useRequest, useWait } from "../request";
import { focusFirstWrong, isEmail } from "../form-helpers";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { errorText } from "../text/errors";
import { fieldText } from "../text/fields";
import { verifyText } from "../text/pages";

/** See the module comment. */
export function VerifyEmail() {
  const { api } = useAuth();
  const flow = useFlow();
  const navigate = useNavigate();
  const params = useSearchParams();
  const t = useText(verifyText);
  const f = useText(fieldText);
  const e = useText(errorText);
  const linkError = params.get("error");
  const [email, setEmail] = useState("");
  const [wrong, setWrong] = useState<string | undefined>();
  const form = useRef<HTMLFormElement>(null);
  const resend = useRequest((signal, to: string) =>
    api.post("/send-verification-email", {
      body: {
        email: to,
        callbackURL: flow.absolute(flow.withReturn("/verify-email")),
      },
      signal,
    }),
  );
  const wait = useWait(resend.problem);

  if (linkError === null) {
    return (
      <Page
        title={t("title")}
        intro={t("confirmed")}
      >
        <Button
          variant="primary"
          className="auth-submit"
          onClick={() => leaveFor(flow.target)}
        >
          {t("continue")}
        </Button>
      </Page>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const to = email.trim();
    const problem =
      to === ""
        ? f("emailRequired")
        : isEmail(to)
          ? undefined
          : f("emailInvalid");
    setWrong(problem);
    if (problem !== undefined) {
      focusFirstWrong(form.current, ["email"]);
      return;
    }
    const sent = await resend.send(to);
    if (sent === undefined) return;
    navigate(flow.withReturn("/check-email", { reason: "verify", email: to }));
  };

  const why = problemSentence(
    e,
    problemOf({ status: 400, error: { code: linkError.toUpperCase() } }),
  );
  return (
    <Page
      title={t("title")}
      intro={`${why} ${t("failedIntro")}`}
      below={
        <p>
          <Link to={flow.withReturn("/sign-in")}>{t("signIn")}</Link>
        </p>
      }
    >
      <FormAlert problem={resend.problem} />
      <form
        ref={form}
        noValidate
        onSubmit={onSubmit}
      >
        <Field
          label={f("emailLabel")}
          error={wrong}
          required
        >
          <TextInput
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={f("emailPlaceholder")}
            value={email}
            disabled={resend.busy}
            onChange={setEmail}
          />
        </Field>
        <SubmitButton
          busy={resend.busy}
          wait={wait}
        >
          {t("submit")}
        </SubmitButton>
      </form>
    </Page>
  );
}
