/**
 * The profile page (`/account`): the name and the app's own profile fields
 * (those it lets the person change, and those it only shows), saved with
 * better-auth's `/update-user`; the e-mail address shown, not
 * changed here. The server's field rules mark the fields it refuses.
 */
import type { FormEvent } from "react";
import type { AuthFieldValue } from "../../../lib/auth/browser/description";
import type { AccountUser } from "./AccountFrame";
import { useEffect, useMemo, useRef, useState } from "react";
import { Field } from "../../kit/components/Field";
import { TextInput } from "../../kit/components/inputs";
import { useI18n, useText } from "../../kit/i18n/context";
import { AppFieldInput } from "../AppFields";
import { useAuth } from "../context";
import { checkFields, fieldBody, serverMessage, shownFields } from "../fields";
import { FormAlert, SubmitButton } from "../form";
import { focusFirstWrong } from "../form-helpers";
import { useRequest, useWait } from "../request";
import { profileText } from "../text/account";
import { fieldText } from "../text/fields";
import { AccountFrame } from "./AccountFrame";

/** The profile page; see the module comment. */
export function Profile() {
  const t = useText(profileText);
  return (
    <AccountFrame
      title={t("title")}
      intro={t("intro")}
    >
      {(user, _session, reload) => (
        <ProfileForm
          user={user}
          onSaved={reload}
        />
      )}
    </AccountFrame>
  );
}

/** What `/update-user` is sent: the name, and the app's own fields. */
type ProfileBody = { readonly name: string } & Readonly<
  Record<string, AuthFieldValue>
>;

/** Props of {@link ProfileForm}. */
interface ProfileFormProps {
  /** The signed-in user, whose values the form starts from. */
  user: AccountUser;
  /** Called once saved, to read the session again. */
  onSaved: () => void;
}

/** The profile's form, started from the user's values. */
function ProfileForm({ user, onSaved }: ProfileFormProps) {
  const { config, api } = useAuth();
  const t = useText(profileText);
  const f = useText(fieldText);
  // A field message the app gave a key is worded in the language shown.
  const wording = useI18n()?.translator ?? null;
  const fields = useMemo(
    () =>
      shownFields(
        config,
        config.description.account.profileFields.filter(
          (field) => field.profile !== false,
        ),
      ),
    [config],
  );
  // A field the app only shows is neither checked nor sent.
  const editable = useMemo(
    () => fields.filter((field) => field.profile === "edit"),
    [fields],
  );
  const [name, setName] = useState(user.name);
  const [values, setValues] = useState(() => {
    const start: Record<string, AuthFieldValue | undefined> = {};
    for (const field of fields) {
      const value = user[field.name];
      start[field.name] =
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
          ? value
          : undefined;
    }
    return start;
  });
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const update = useRequest((signal, body: ProfileBody) =>
    api.post("/update-user", { body, signal }),
  );
  const wait = useWait(update.problem);
  const fromServer = useMemo(() => {
    const named: Record<string, string> = {};
    for (const field of update.problem?.fields ?? []) {
      named[field.name] = serverMessage(field, wording);
    }
    return named;
  }, [update.problem, wording]);
  useEffect(() => {
    focusFirstWrong(form.current, Object.keys(fromServer));
  }, [fromServer]);
  const errorOf = (field: string): string | undefined =>
    wrong[field] ?? fromServer[field];

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    const next: Record<string, string> = {};
    if (name.trim() === "") next.name = f("nameRequired");
    Object.assign(next, checkFields(editable, values, wording));
    setWrong(next);
    if (Object.keys(next).length > 0) {
      focusFirstWrong(form.current, Object.keys(next));
      return;
    }
    const answer = await update.send({
      name: name.trim(),
      ...fieldBody(editable, values),
    });
    if (answer === undefined) return;
    setSaved(true);
    onSaved();
  };

  return (
    <>
      <FormAlert
        problem={update.problem?.fields.length ? null : update.problem}
      />
      <p
        role="status"
        className="auth-hint"
      >
        {saved ? t("saved") : ""}
      </p>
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
            disabled={update.busy}
            onChange={(value) => {
              setName(value);
              setSaved(false);
            }}
          />
        </Field>
        <Field label={f("emailLabel")}>
          <TextInput
            name="email"
            type="email"
            autoComplete="email"
            placeholder={f("emailPlaceholder")}
            value={user.email}
            readOnly
            onChange={() => {}}
          />
        </Field>
        {fields.map((field) => (
          <AppFieldInput
            key={field.name}
            field={field}
            value={values[field.name]}
            error={errorOf(field.name)}
            disabled={update.busy || field.profile !== "edit"}
            onChange={(value) => {
              setValues((now) => ({ ...now, [field.name]: value }));
              setSaved(false);
            }}
          />
        ))}
        <SubmitButton
          busy={update.busy}
          wait={wait}
        >
          {t("save")}
        </SubmitButton>
      </form>
    </>
  );
}
