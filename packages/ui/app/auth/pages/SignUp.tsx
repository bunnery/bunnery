/**
 * Create an account: name, e-mail, password (and a username when the app
 * takes them), then the app's own fields, each checked with the server's
 * own rules first. With e-mail confirmation on, the next page says to check
 * the inbox, whatever the answer, so the page never says whether an address
 * already has an account.
 */
import type { FormEvent } from "react";
import type { AuthFieldValue } from "../../../lib/auth/browser/description";
import { useEffect, useMemo, useRef, useState } from "react";
import { Field } from "../../kit/components/Field";
import { TextInput } from "../../kit/components/inputs";
import { PasswordInput } from "../../kit/components/PasswordInput";
import { useI18n, useText } from "../../kit/i18n/context";
import { useNavigate } from "../../kit/routing";
import { AppFieldInput } from "../AppFields";
import {
  checkFields,
  fieldBody,
  initialValues,
  serverMessage,
  shownFields,
} from "../fields";
import { useAuth } from "../context";
import { useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { useRequest, useWait } from "../request";
import { focusFirstWrong, isEmail, passwordLength } from "../form-helpers";
import { Page } from "../frame/Page";
import { linkTo } from "../links";
import { Link } from "../router";
import { fieldText } from "../text/fields";
import { signUpText } from "../text/pages";

/** What `/sign-up/email` is sent: better-auth's fields, and the app's own. */
type SignUpBody = {
  readonly name: string;
  readonly email: string;
  readonly password: string;
  readonly callbackURL: string;
  readonly username?: string;
} & Readonly<Record<string, AuthFieldValue>>;

/** See the module comment. */
export function SignUp() {
  const { config, api } = useAuth();
  const { description } = config;
  const flow = useFlow();
  const navigate = useNavigate();
  const t = useText(signUpText);
  const f = useText(fieldText);
  // A field message the app gave a key is worded in the language shown.
  const wording = useI18n()?.translator ?? null;
  const fields = useMemo(
    () =>
      shownFields(
        config,
        description.signUp.fields.filter((field) => field.signUp),
      ),
    [config, description.signUp.fields],
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [values, setValues] = useState(() => initialValues(fields));
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const { minLength, maxLength } = description.password;
  const usernames = description.signIn.username;

  const signUp = useRequest((signal, body: SignUpBody) =>
    api.post("/sign-up/email", { body, signal }),
  );
  const wait = useWait(signUp.problem);

  // The server's field rules name the wrong fields: each is marked, and the first focused.
  const fromServer = useMemo(() => {
    const named: Record<string, string> = {};
    for (const field of signUp.problem?.fields ?? []) {
      named[field.name] = serverMessage(field, wording);
    }
    return named;
  }, [signUp.problem, wording]);
  useEffect(() => {
    focusFirstWrong(form.current, Object.keys(fromServer));
  }, [fromServer]);
  const errorOf = (name: string): string | undefined =>
    wrong[name] ?? fromServer[name];

  if (!description.signUp.enabled || !config.pages.signUp) {
    return (
      <Page
        title={t("unavailableTitle")}
        intro={t("unavailableBody")}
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

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (name.trim() === "") next.name = f("nameRequired");
    if (email.trim() === "") next.email = f("emailRequired");
    else if (!isEmail(email)) next.email = f("emailInvalid");
    if (usernames && username.trim() === "")
      next.username = t("usernameRequired");
    if (password === "") next.password = f("passwordRequired");
    else if (passwordLength(password) < minLength)
      next.password = f("passwordTooShort", { min: minLength });
    else if (passwordLength(password) > maxLength)
      next.password = f("passwordTooLong", { max: maxLength });
    Object.assign(next, checkFields(fields, values, wording));
    setWrong(next);
    if (Object.keys(next).length > 0) {
      focusFirstWrong(form.current, Object.keys(next));
      return;
    }
    const body: SignUpBody = {
      name: name.trim(),
      email: email.trim(),
      password,
      callbackURL: flow.absolute(flow.withReturn("/verify-email")),
      ...(usernames ? { username: username.trim() } : {}),
      ...fieldBody(fields, values),
    };
    const answer = await signUp.send(body);
    if (answer === undefined) return;
    if (description.signUp.verifyEmail) {
      navigate(
        flow.withReturn("/check-email", {
          reason: "sign-up",
          email: email.trim(),
        }),
      );
      return;
    }
    flow.leave(flow.target);
  };

  const setValue = (field: string, value: AuthFieldValue | undefined) =>
    setValues((now) => ({ ...now, [field]: value }));

  return (
    <Page
      title={t("title")}
      below={
        <p>
          {t.rich("haveAccount", {
            link: linkTo(flow.withReturn("/sign-in")),
          })}
        </p>
      }
    >
      <FormAlert
        problem={signUp.problem?.fields.length ? null : signUp.problem}
      />
      <form
        ref={form}
        noValidate
        onSubmit={onSubmit}
      >
        <Field
          label={f("nameLabel")}
          error={errorOf("name")}
          required
        >
          <TextInput
            name="name"
            autoComplete="name"
            placeholder={f("namePlaceholder")}
            value={name}
            disabled={signUp.busy}
            onChange={setName}
          />
        </Field>
        <Field
          label={f("emailLabel")}
          error={errorOf("email")}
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
            disabled={signUp.busy}
            onChange={setEmail}
          />
        </Field>
        {usernames && (
          <Field
            label={t("usernameLabel")}
            error={errorOf("username")}
            required
          >
            <TextInput
              name="username"
              autoComplete="username"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={t("usernamePlaceholder")}
              value={username}
              disabled={signUp.busy}
              onChange={setUsername}
            />
          </Field>
        )}
        <Field
          label={f("passwordLabel")}
          hint={f("newPasswordHint", { min: minLength })}
          error={errorOf("password")}
          required
        >
          <PasswordInput
            name="password"
            autoComplete="new-password"
            placeholder={f("newPasswordPlaceholder", { min: minLength })}
            maxLength={maxLength}
            value={password}
            disabled={signUp.busy}
            onChange={setPassword}
          />
        </Field>
        {fields.map((field) => (
          <AppFieldInput
            key={field.name}
            field={field}
            value={values[field.name]}
            error={errorOf(field.name)}
            disabled={signUp.busy}
            onChange={(value) => setValue(field.name, value)}
          />
        ))}
        <SubmitButton
          busy={signUp.busy}
          wait={wait}
        >
          {t("submit")}
        </SubmitButton>
      </form>
    </Page>
  );
}
