/**
 * Sign in with a code sent by e-mail (better-auth's `email-otp` plugin):
 * the address, then the 6-digit code, sent as soon as it is whole, then on
 * to where the person was going. "Send a new code" and "Use another
 * address" stay at hand; a wrong or expired code is said in words.
 */
import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { Button } from "../../kit/components/Button";
import { CodeInput } from "../../kit/components/CodeInput";
import { Field } from "../../kit/components/Field";
import { TextInput } from "../../kit/components/inputs";
import { useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { leaveFor, useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { focusFirstWrong, isEmail } from "../form-helpers";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { useRequest, useWait } from "../request";
import { CODE_LENGTH } from "../twoFactor";
import { fieldText } from "../text/fields";
import { emailCodeText } from "../text/passwordless";
import { NotFound } from "./NotFound";

/** See the module comment. */
export function EmailCode() {
  const { config, api } = useAuth();
  const flow = useFlow();
  const t = useText(emailCodeText);
  const f = useText(fieldText);
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState<string | undefined>();
  const form = useRef<HTMLFormElement>(null);
  const send = useRequest((signal, to: string) =>
    api.post("/email-otp/send-verification-otp", {
      body: { email: to, type: "sign-in" },
      signal,
    }),
  );
  const verify = useRequest((signal, to: string, otp: string) =>
    api.post("/sign-in/email-otp", { body: { email: to, otp }, signal }),
  );
  const wait = useWait(send.problem ?? verify.problem);

  if (!config.description.signIn.emailCode) return <NotFound />;

  const below = (
    <p>
      <Link to={flow.withReturn("/sign-in")}>{t("back")}</Link>
    </p>
  );

  const onSend = async (event: FormEvent) => {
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
    const answer = await send.send(to);
    if (answer === undefined) return;
    setCode("");
    setSentTo(to);
  };

  const submit = async (value: string) => {
    if (sentTo === null) return;
    if (value.length < CODE_LENGTH) {
      setWrong(t("codeRequired"));
      focusFirstWrong(form.current, ["code"]);
      return;
    }
    setWrong(undefined);
    const answer = await verify.send(sentTo, value);
    if (answer === undefined) {
      setCode("");
      return;
    }
    leaveFor(flow.target);
  };

  if (sentTo === null) {
    return (
      <Page
        title={t("title")}
        intro={t("intro")}
        below={below}
      >
        <FormAlert problem={send.problem} />
        <form
          ref={form}
          noValidate
          onSubmit={onSend}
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
              disabled={send.busy}
              onChange={setEmail}
            />
          </Field>
          <SubmitButton
            busy={send.busy}
            wait={wait}
          >
            {t("send")}
          </SubmitButton>
        </form>
      </Page>
    );
  }

  return (
    <Page
      title={t("title")}
      intro={t("sent", { email: sentTo })}
      below={below}
    >
      <FormAlert problem={verify.problem ?? send.problem} />
      <form
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit(code);
        }}
      >
        <Field
          label={t("codeLabel")}
          error={wrong}
          required
        >
          <CodeInput
            name="code"
            length={CODE_LENGTH}
            value={code}
            error={verify.problem ?? wrong}
            disabled={verify.busy}
            onChange={setCode}
            onComplete={(value) => void submit(value)}
          />
        </Field>
        <SubmitButton
          busy={verify.busy}
          wait={wait}
        >
          {t("submit")}
        </SubmitButton>
        <div className="auth-actions auth-actions-after">
          <Button
            className="auth-submit"
            disabled={send.busy || verify.busy || wait > 0}
            aria-busy={send.busy || undefined}
            onClick={async () => {
              setCode("");
              verify.clear();
              await send.send(sentTo);
            }}
          >
            {t("resend")}
          </Button>
          <Button
            variant="ghost"
            className="auth-submit"
            disabled={verify.busy}
            onClick={() => {
              setSentTo(null);
              setCode("");
              verify.clear();
              send.clear();
            }}
          >
            {t("changeEmail")}
          </Button>
        </div>
      </form>
    </Page>
  );
}
