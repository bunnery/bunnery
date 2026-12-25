/**
 * The security page (`/account/security`), in the sections the instance has:
 * the password (`/change-password`, with "sign out of all other devices";
 * an account that signs in without one is told so), the e-mail address
 * (`/change-email`, when the app lets it change: a link to the new address
 * confirms it), passkeys (`/passkey/list-user-passkeys`, added through the
 * browser's prompt and `verify-registration`, removed with
 * `delete-passkey`, renamed with `update-passkey`), and linked accounts (`/list-accounts`, `/link-social`,
 * which leaves for the provider, and `/unlink-account`). A change better-auth
 * keeps for a recent sign-in offers to sign in again and come back.
 */
import type { FormEvent, ReactNode } from "react";
import type { AuthProblem } from "../errors";
import type { AccountUser } from "./AccountFrame";
import { useRef, useState } from "react";
import { Button } from "../../kit/components/Button";
import { EmptyState } from "../../kit/components/EmptyState";
import { Field } from "../../kit/components/Field";
import { Checkbox, TextInput } from "../../kit/components/inputs";
import { PasswordInput } from "../../kit/components/PasswordInput";
import { useFormat, useText } from "../../kit/i18n/context";
import { useLocation } from "../../kit/routing";
import {
  creationOptionsFromJSON,
  credentialToJSON,
  passkeysSupported,
} from "../../kit/webauthn";
import { useAuth } from "../context";
import { useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { focusFirstWrong, isEmail, passwordLength } from "../form-helpers";
import { Link } from "../router";
import { useRequest, useWait } from "../request";
import { accountText, securityText } from "../text/account";
import { fieldText } from "../text/fields";
import { useCall } from "../useCall";
import { AccountFrame } from "./AccountFrame";

/** One account as `/list-accounts` answers it. */
interface LinkedAccount {
  /** Better-auth's id of the link. */
  id: string;
  /** The provider: `credential` for the password, else the provider's id. */
  providerId: string;
  /** The account's id at the provider. */
  accountId: string;
}

/** One passkey as `/passkey/list-user-passkeys` answers it. */
interface ListedPasskey {
  /** Its id. */
  id: string;
  /** The name it was given, if any. */
  name?: string | null;
  /** When it was added. */
  createdAt: string | Date;
}

/** Codes better-auth answers for a change that needs a recent sign-in. */
const NEEDS_FRESH = new Set(["SESSION_NOT_FRESH", "SESSION_EXPIRED"]);

/** The security page; see the module comment. */
export function Security() {
  const t = useText(securityText);
  return (
    <AccountFrame
      title={t("title")}
      intro={t("intro")}
    >
      {(user) => <SecuritySections user={user} />}
    </AccountFrame>
  );
}

/** Props of a section that needs the user. */
interface SectionProps {
  /** The signed-in user. */
  user: AccountUser;
}

/** The sections, after the linked accounts they read are loaded. */
function SecuritySections({ user }: SectionProps) {
  const { config, api } = useAuth();
  const a = useText(accountText);
  const t = useText(securityText);
  const { account, signIn } = config.description;
  const accounts = useCall(
    async (signal) => {
      const result = await api.get("/list-accounts", { signal });
      if (!result.ok)
        throw new Error(`list-accounts answered ${result.status}`);
      return (result.data ?? []) as unknown as LinkedAccount[];
    },
    { immediate: [] },
  );
  const linkable = account.linkSocial && signIn.social.length > 0;

  if (accounts.state.status === "failed") {
    return (
      <div className="auth-account-body">
        <p className="auth-intro">{t("linkedFailed")}</p>
        <Button
          variant="primary"
          onClick={() => void accounts.run()}
        >
          {a("retry")}
        </Button>
      </div>
    );
  }
  if (accounts.state.status !== "done") {
    return (
      <span
        className="auth-skeleton auth-skeleton-field"
        role="status"
      >
        <span className="visually-hidden">{t("linkedLoading")}</span>
      </span>
    );
  }
  const linked = accounts.state.data;
  return (
    <div className="auth-account-body">
      <PasswordSection
        hasPassword={linked.some((each) => each.providerId === "credential")}
      />
      {account.changeEmail && <EmailSection user={user} />}
      {account.passkeys && passkeysSupported() && <PasskeySection />}
      {linkable && (
        <LinkedSection
          accounts={linked}
          onChange={() => void accounts.run()}
        />
      )}
    </div>
  );
}

/** Props of {@link FreshLink}. */
interface FreshLinkProps {
  /** The problem a change answered, or `null`. */
  problem: AuthProblem | null;
}

/** For a change that needs a recent sign-in: a link to sign in again and come back. */
function FreshLink({ problem }: FreshLinkProps) {
  const { config } = useAuth();
  const t = useText(securityText);
  const location = useLocation();
  if (problem?.code == null || !NEEDS_FRESH.has(problem.code)) return null;
  return (
    <Link
      to={`/sign-in?${new URLSearchParams({
        [config.returnParam]: `${config.basePath}${location.path ?? "/account/security"}`,
      }).toString()}`}
    >
      {t("signInAgain")}
    </Link>
  );
}

/** Props of {@link Section}. */
interface SectionFrameProps {
  /** The heading's id, which names the section. */
  id: string;
  /** The heading. */
  title: string;
  /** The section's content. */
  children: ReactNode;
}

/** One section of the page, named by its heading. */
function Section({ id, title, children }: SectionFrameProps) {
  return (
    <section
      className="auth-account-section"
      aria-labelledby={id}
    >
      <h2
        id={id}
        className="auth-section-title"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Props of {@link PasswordSection}. */
interface PasswordSectionProps {
  /** Whether the account has a password (a `credential` account). */
  hasPassword: boolean;
}

/** The password section. */
function PasswordSection({ hasPassword }: PasswordSectionProps) {
  const { config, api } = useAuth();
  const t = useText(securityText);
  const f = useText(fieldText);
  const { minLength, maxLength } = config.description.password;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [others, setOthers] = useState(true);
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const change = useRequest(
    (
      signal,
      body: {
        currentPassword: string;
        newPassword: string;
        revokeOtherSessions: boolean;
      },
    ) => api.post("/change-password", { body, signal }),
  );
  const wait = useWait(change.problem);

  if (!hasPassword) {
    return (
      <Section
        id="auth-security-password"
        title={t("passwordHeading")}
      >
        <p className="auth-intro">{t("noPassword")}</p>
      </Section>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setDone(false);
    const found: Record<string, string> = {};
    if (current === "") found.currentPassword = f("passwordRequired");
    if (next === "") found.newPassword = f("passwordRequired");
    else if (passwordLength(next) < minLength)
      found.newPassword = f("passwordTooShort", { min: minLength });
    else if (passwordLength(next) > maxLength)
      found.newPassword = f("passwordTooLong", { max: maxLength });
    setWrong(found);
    if (Object.keys(found).length > 0) {
      focusFirstWrong(form.current, Object.keys(found));
      return;
    }
    const answer = await change.send({
      currentPassword: current,
      newPassword: next,
      revokeOtherSessions: others,
    });
    if (answer === undefined) return;
    setCurrent("");
    setNext("");
    setDone(true);
  };

  return (
    <Section
      id="auth-security-password"
      title={t("passwordHeading")}
    >
      <FormAlert problem={change.problem}>
        <FreshLink problem={change.problem} />
      </FormAlert>
      <p
        role="status"
        className="auth-hint"
      >
        {done ? t("passwordChanged") : ""}
      </p>
      <form
        ref={form}
        noValidate
        onSubmit={onSubmit}
      >
        <Field
          label={t("currentPassword")}
          error={wrong.currentPassword}
          required
        >
          <PasswordInput
            name="currentPassword"
            autoComplete="current-password"
            placeholder={f("passwordPlaceholder")}
            value={current}
            disabled={change.busy}
            onChange={setCurrent}
          />
        </Field>
        <Field
          label={t("newPassword")}
          error={wrong.newPassword}
          required
        >
          <PasswordInput
            name="newPassword"
            autoComplete="new-password"
            placeholder={f("newPasswordPlaceholder", { min: minLength })}
            maxLength={maxLength}
            value={next}
            disabled={change.busy}
            onChange={setNext}
          />
        </Field>
        <div className="auth-row">
          <Checkbox
            label={t("revokeOthers")}
            checked={others}
            disabled={change.busy}
            onChange={setOthers}
          />
        </div>
        <SubmitButton
          busy={change.busy}
          wait={wait}
        >
          {t("changePassword")}
        </SubmitButton>
      </form>
    </Section>
  );
}

/** The e-mail section. */
function EmailSection({ user }: SectionProps) {
  const { api } = useAuth();
  const flow = useFlow();
  const t = useText(securityText);
  const f = useText(fieldText);
  const [email, setEmail] = useState("");
  const [wrong, setWrong] = useState<string | undefined>();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const change = useRequest((signal, newEmail: string) =>
    api.post("/change-email", {
      body: { newEmail, callbackURL: flow.absolute("/account/security") },
      signal,
    }),
  );
  const wait = useWait(change.problem);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSentTo(null);
    const value = email.trim();
    const found =
      value === ""
        ? f("emailRequired")
        : !isEmail(value)
          ? f("emailInvalid")
          : value.toLowerCase() === user.email.toLowerCase()
            ? t("emailSame")
            : undefined;
    setWrong(found);
    if (found !== undefined) return;
    const answer = await change.send(value);
    if (answer === undefined) return;
    setSentTo(value);
    setEmail("");
  };

  return (
    <Section
      id="auth-security-email"
      title={t("emailHeading")}
    >
      <p className="auth-intro">{t("emailCurrent", { email: user.email })}</p>
      <FormAlert problem={change.problem}>
        <FreshLink problem={change.problem} />
      </FormAlert>
      <p
        role="status"
        className="auth-hint"
      >
        {sentTo === null ? "" : t("emailSent", { email: sentTo })}
      </p>
      <form
        noValidate
        onSubmit={onSubmit}
      >
        <Field
          label={t("newEmail")}
          error={wrong}
          required
        >
          <TextInput
            name="newEmail"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={f("emailPlaceholder")}
            value={email}
            disabled={change.busy}
            onChange={setEmail}
          />
        </Field>
        <SubmitButton
          busy={change.busy}
          wait={wait}
        >
          {t("changeEmail")}
        </SubmitButton>
      </form>
    </Section>
  );
}

/** The passkeys section. */
function PasskeySection() {
  const { api } = useAuth();
  const t = useText(securityText);
  const format = useFormat();
  const [said, setSaid] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const list = useCall(
    async (signal) => {
      const result = await api.get("/passkey/list-user-passkeys", { signal });
      if (!result.ok) {
        throw new Error(`list-user-passkeys answered ${result.status}`);
      }
      return (result.data ?? []) as unknown as ListedPasskey[];
    },
    { immediate: [] },
  );
  const options = useRequest((signal) =>
    api.get("/passkey/generate-register-options", { signal }),
  );
  const register = useRequest((signal, response: Record<string, unknown>) =>
    api.post("/passkey/verify-registration", { body: { response }, signal }),
  );
  const remove = useRequest((signal, id: string) =>
    api.post("/passkey/delete-passkey", { body: { id }, signal }),
  );
  const rename = useRequest((signal, body: { id: string; name: string }) =>
    api.post("/passkey/update-passkey", { body, signal }),
  );
  const busy = options.busy || register.busy || remove.busy;
  const problem =
    options.problem ?? register.problem ?? remove.problem ?? rename.problem;

  const add = async () => {
    setSaid("");
    setCancelled(false);
    const json = await options.send();
    if (json === undefined) return;
    let credential: Credential | null = null;
    try {
      credential = await navigator.credentials.create({
        publicKey: creationOptionsFromJSON(json as Record<string, unknown>),
      });
    } catch {
      credential = null;
    }
    if (credential === null) {
      setCancelled(true);
      return;
    }
    const answer = await register.send(
      credentialToJSON(credential as PublicKeyCredential) as Record<
        string,
        unknown
      >,
    );
    if (answer === undefined) return;
    setSaid(t("passkeyAddedSaid"));
    void list.run();
  };

  const passkeys = list.state.data ?? [];
  const loading =
    list.state.status !== "done" && list.state.status !== "failed";
  return (
    <Section
      id="auth-security-passkeys"
      title={t("passkeysHeading")}
    >
      <FormAlert
        problem={problem}
        message={cancelled ? t("passkeyCancelled") : undefined}
      >
        <FreshLink problem={problem} />
      </FormAlert>
      <p
        role="status"
        className="auth-hint"
      >
        {said}
      </p>
      {loading ? (
        <span
          className="auth-skeleton auth-skeleton-field"
          role="status"
        >
          <span className="visually-hidden">{t("passkeysLoading")}</span>
        </span>
      ) : passkeys.length === 0 ? (
        <EmptyState
          title={t("noPasskeys")}
          description={t("noPasskeysBody")}
        />
      ) : (
        <ul className="auth-sessions">
          {passkeys.map((passkey) => (
            <PasskeyRow
              key={passkey.id}
              passkey={passkey}
              busy={busy || rename.busy}
              added={t("passkeyAdded", {
                date: format.date(new Date(passkey.createdAt)),
              })}
              onRemove={async (name) => {
                setSaid("");
                const answer = await remove.send(passkey.id);
                if (answer === undefined) return;
                setSaid(t("passkeyRemoved", { name }));
                void list.run();
              }}
              onRename={async (name) => {
                setSaid("");
                const answer = await rename.send({ id: passkey.id, name });
                if (answer === undefined) return false;
                setSaid(t("passkeyRenamed", { name }));
                void list.run();
                return true;
              }}
            />
          ))}
        </ul>
      )}
      <Button
        className="auth-submit"
        disabled={busy}
        aria-busy={options.busy || register.busy || undefined}
        onClick={() => void add()}
      >
        {t("addPasskey")}
      </Button>
    </Section>
  );
}

/** Props of {@link PasskeyRow}. */
interface PasskeyRowProps {
  /** The passkey. */
  passkey: ListedPasskey;
  /** Whether a change is on its way, which holds the row's buttons. */
  busy: boolean;
  /** When it was added, in words. */
  added: string;
  /** Removes it; given the name it is shown by. */
  onRemove: (name: string) => Promise<void>;
  /** Renames it; resolves `true` once the new name is saved. */
  onRename: (name: string) => Promise<boolean>;
}

/**
 * One passkey: its name and when it was added, with "Rename" and "Remove".
 * "Rename" turns the row into a one-field form (better-auth takes any name
 * that is not blank once trimmed); Escape or "Cancel" puts the row back and
 * the focus on "Rename".
 */
function PasskeyRow({
  passkey,
  busy,
  added,
  onRemove,
  onRename,
}: PasskeyRowProps) {
  const t = useText(securityText);
  const name = passkey.name || t("unnamedPasskey");
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState<string | undefined>();
  const renameButton = useRef<HTMLButtonElement>(null);

  const close = () => {
    setEditing(false);
    setWrong(undefined);
    queueMicrotask(() => renameButton.current?.focus());
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const next = value.trim();
    if (next === "") {
      setWrong(t("passkeyNameRequired"));
      return;
    }
    setWrong(undefined);
    if (await onRename(next)) close();
  };

  if (editing) {
    return (
      <li className="auth-session">
        <form
          noValidate
          className="auth-session-edit"
          aria-label={t("renamePasskeyNamed", { name })}
          onSubmit={onSubmit}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              close();
            }
          }}
        >
          <Field
            label={t("passkeyName")}
            error={wrong}
            required
          >
            <TextInput
              name="passkeyName"
              autoComplete="off"
              autoFocus
              placeholder={t("passkeyNamePlaceholder")}
              value={value}
              disabled={busy}
              onChange={setValue}
            />
          </Field>
          <div className="auth-session-edit-actions">
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={busy}
              aria-busy={busy || undefined}
            >
              {t("savePasskeyName")}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={close}
            >
              {t("cancelRename")}
            </Button>
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className="auth-session">
      <div className="auth-session-main">
        <p className="auth-session-device">{name}</p>
        <p className="auth-session-facts">{added}</p>
      </div>
      <div className="auth-session-edit-actions">
        <Button
          ref={renameButton}
          size="sm"
          disabled={busy}
          aria-label={t("renamePasskeyNamed", { name })}
          onClick={() => {
            setValue(passkey.name ?? "");
            setEditing(true);
          }}
        >
          {t("renamePasskey")}
        </Button>
        <Button
          size="sm"
          disabled={busy}
          aria-label={t("removePasskeyNamed", { name })}
          onClick={() => void onRemove(name)}
        >
          {t("removePasskey")}
        </Button>
      </div>
    </li>
  );
}

/** Props of {@link LinkedSection}. */
interface LinkedSectionProps {
  /** The accounts linked now. */
  accounts: readonly LinkedAccount[];
  /** Called once one is unlinked, to read them again. */
  onChange: () => void;
}

/** The linked accounts section. */
function LinkedSection({ accounts, onChange }: LinkedSectionProps) {
  const { config, api } = useAuth();
  const flow = useFlow();
  const t = useText(securityText);
  const [said, setSaid] = useState("");
  const [leaving, setLeaving] = useState<string | null>(null);
  const link = useRequest((signal, provider: string) =>
    api.post("/link-social", {
      body: {
        provider,
        callbackURL: flow.absolute("/account/security"),
        errorCallbackURL: flow.absolute("/error"),
        disableRedirect: true,
      },
      signal,
    }),
  );
  const unlink = useRequest(
    (signal, body: { providerId: string; accountId: string }) =>
      api.post("/unlink-account", { body, signal }),
  );
  const busy = link.busy || unlink.busy || leaving !== null;
  const problem = link.problem ?? unlink.problem;

  return (
    <Section
      id="auth-security-linked"
      title={t("linkedHeading")}
    >
      <p className="auth-intro">{t("linkedIntro")}</p>
      <FormAlert problem={problem}>
        <FreshLink problem={problem} />
      </FormAlert>
      <p
        role="status"
        className="auth-hint"
      >
        {said}
      </p>
      <ul className="auth-sessions">
        {config.description.signIn.social.map((provider) => {
          const linked = accounts.find(
            (account) => account.providerId === provider.id,
          );
          return (
            <li
              key={provider.id}
              className="auth-session"
            >
              <div className="auth-session-main">
                <p className="auth-session-device">
                  {provider.name}
                  {linked !== undefined && (
                    <span className="auth-badge">{t("linked")}</span>
                  )}
                </p>
              </div>
              {linked === undefined ? (
                <Button
                  size="sm"
                  disabled={busy}
                  aria-busy={
                    (link.busy && leaving === provider.name) || undefined
                  }
                  onClick={async () => {
                    setLeaving(provider.name);
                    const answer = await link.send(provider.id);
                    if (answer?.url === undefined) {
                      setLeaving(null);
                      return;
                    }
                    window.location.assign(answer.url);
                  }}
                >
                  {t("link", { provider: provider.name })}
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setSaid("");
                    const answer = await unlink.send({
                      providerId: linked.providerId,
                      accountId: linked.accountId,
                    });
                    if (answer === undefined) return;
                    setSaid(t("unlinked", { provider: provider.name }));
                    onChange();
                  }}
                >
                  {t("unlink", { provider: provider.name })}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
