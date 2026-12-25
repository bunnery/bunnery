/**
 * Sign in with an e-mail (or a username, when the app takes them) and a
 * password, and the other ways the app has under it (`SignInMethods`). A visitor already signed in is sent on, or, when they arrived
 * with somewhere to go back to, asked whether to continue or use another
 * account (never bounced without asking, which could loop).
 */
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../kit/components/Button";
import { Field } from "../../kit/components/Field";
import { Checkbox, TextInput } from "../../kit/components/inputs";
import { PasswordInput } from "../../kit/components/PasswordInput";
import { useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { leaveFor, useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { useRequest, useWait } from "../request";
import { focusFirstWrong, isEmail } from "../form-helpers";
import { Page } from "../frame/Page";
import { linkTo } from "../links";
import { Link } from "../router";
import { useNavigate } from "../../kit/routing";
import { fieldText } from "../text/fields";
import { signInText } from "../text/pages";
import { useSession } from "../session";
import { SignInMethods } from "./SignInMethods";

/** See the module comment. */
export function SignIn() {
  const { config, api } = useAuth();
  const { description, pages } = config;
  const flow = useFlow();
  const navigate = useNavigate();
  const t = useText(signInText);
  const f = useText(fieldText);
  const session = useSession();
  const [another, setAnother] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const usernames = description.signIn.username;
  const withPassword = description.signIn.email || usernames;

  const signIn = useRequest(
    (signal, who: string, secret: string, keep: boolean) =>
      usernames && !who.includes("@")
        ? api.post("/sign-in/username", {
            body: { username: who, password: secret, rememberMe: keep },
            signal,
          })
        : api.post("/sign-in/email", {
            body: {
              email: who,
              password: secret,
              rememberMe: keep,
              callbackURL: flow.absolute(flow.withReturn("/verify-email")),
            },
            signal,
          }),
  );
  const resend = useRequest((signal, email: string) =>
    api.post("/send-verification-email", {
      body: {
        email,
        callbackURL: flow.absolute(flow.withReturn("/verify-email")),
      },
      signal,
    }),
  );
  const wait = useWait(signIn.problem);

  const user =
    session.state.status === "done" && !another
      ? (session.state.data?.user ?? null)
      : null;
  useEffect(() => {
    if (user !== null && flow.kept === null) leaveFor(flow.target);
  }, [user, flow]);

  if (user !== null) {
    if (flow.kept === null) {
      return (
        <Page
          title={t("title")}
          intro={t("goingOn")}
        />
      );
    }
    return (
      <Page
        title={t("signedInAs", { email: user.email })}
        intro={t("signedInBody")}
      >
        <div className="auth-actions">
          <Button
            variant="primary"
            className="auth-submit"
            onClick={() => leaveFor(flow.target)}
          >
            {t("continue")}
          </Button>
          <Button
            className="auth-submit"
            onClick={() => setAnother(true)}
          >
            {t("another")}
          </Button>
        </div>
      </Page>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const who = identifier.trim();
    const next: Record<string, string> = {};
    if (who === "") {
      next.identifier = usernames
        ? f("identifierRequired")
        : f("emailRequired");
    } else if (!usernames && !isEmail(who)) {
      next.identifier = f("emailInvalid");
    }
    if (password === "") next.password = f("passwordRequired");
    setWrong(next);
    if (Object.keys(next).length > 0) {
      focusFirstWrong(form.current, Object.keys(next));
      return;
    }
    const answer = await signIn.send(who, password, remember);
    if (answer === undefined) return;
    if ("twoFactorRedirect" in answer && answer.twoFactorRedirect === true) {
      const named =
        "twoFactorMethods" in answer && Array.isArray(answer.twoFactorMethods)
          ? (answer.twoFactorMethods as unknown[]).filter(
              (method): method is string => typeof method === "string",
            )
          : null;
      navigate(
        flow.withReturn(
          "/two-factor",
          named === null ? {} : { methods: named.join(",") },
        ),
      );
      return;
    }
    leaveFor(flow.target);
  };

  const notVerified = signIn.problem?.code === "EMAIL_NOT_VERIFIED";
  const showSignUp = description.signUp.enabled && pages.signUp;
  const showForgot = description.password.reset && pages.forgotPassword;

  return (
    <Page
      title={t("title")}
      below={
        showSignUp ? (
          <p>
            {t.rich("noAccount", {
              link: linkTo(flow.withReturn("/sign-up")),
            })}
          </p>
        ) : undefined
      }
    >
      <FormAlert problem={resend.problem ?? signIn.problem}>
        {notVerified && isEmail(identifier) && (
          <button
            type="button"
            className="auth-inline-action"
            disabled={resend.busy}
            onClick={async () => {
              const sent = await resend.send(identifier.trim());
              if (sent !== undefined) {
                navigate(
                  flow.withReturn("/check-email", {
                    reason: "verify",
                    email: identifier.trim(),
                  }),
                );
              }
            }}
          >
            {t("notVerified")}
          </button>
        )}
      </FormAlert>
      {withPassword && (
        <form
          ref={form}
          noValidate
          onSubmit={onSubmit}
        >
          <Field
            label={usernames ? f("identifierLabel") : f("emailLabel")}
            error={wrong.identifier}
            required
          >
            <TextInput
              name="identifier"
              type={usernames ? "text" : "email"}
              autoComplete={
                description.signIn.passkey ? "username webauthn" : "username"
              }
              autoCapitalize="off"
              spellCheck={false}
              placeholder={
                usernames ? f("identifierPlaceholder") : f("emailPlaceholder")
              }
              value={identifier}
              disabled={signIn.busy}
              onChange={(value) => setIdentifier(value)}
            />
          </Field>
          <Field
            label={f("passwordLabel")}
            error={wrong.password}
            required
          >
            <PasswordInput
              name="password"
              placeholder={f("passwordPlaceholder")}
              value={password}
              disabled={signIn.busy}
              onChange={setPassword}
            />
          </Field>
          <div className="auth-row">
            <Checkbox
              label={t("remember")}
              checked={remember}
              disabled={signIn.busy}
              onChange={setRemember}
            />
            {showForgot && (
              <Link to={flow.withReturn("/forgot-password")}>
                {t("forgot")}
              </Link>
            )}
          </div>
          <SubmitButton
            busy={signIn.busy}
            wait={wait}
          >
            {t("submit")}
          </SubmitButton>
        </form>
      )}
      <SignInMethods divided={withPassword} />
    </Page>
  );
}
