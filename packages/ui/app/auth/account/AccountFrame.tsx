/**
 * The frame of the account pages: the visitor's session read first (a
 * skeleton while it is, a link to sign in when nobody is, a retry when it
 * could not be read), then the page in the card under a section menu of the
 * account pages the instance has. The page gets the signed-in user and
 * session.
 */
import type { ReactNode } from "react";
import type { User } from "../api/routes.gen";
import { Button } from "../../kit/components/Button";
import { revealOnLeave } from "../../kit/components/reveal";
import { useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { Page } from "../frame/Page";
import { useLocation } from "../../kit/routing";
import { Link } from "../router";
import { useSession } from "../session";
import { accountText } from "../text/account";

/** The signed-in user, as better-auth's `get-session` answers it. */
export interface AccountUser {
  /** The user's id. */
  readonly id: string;
  /** Their name. */
  readonly name: string;
  /** Their e-mail address. */
  readonly email: string;
  /** Whether two-factor sign-in is on. */
  readonly twoFactorEnabled?: boolean | null;
  /** The app's own fields, by name. */
  readonly [field: string]: FieldValue;
}

/** A user field's value as the pages read it: a plain value, or nothing. */
type FieldValue = string | number | boolean | null | undefined;

/** Any value a field can hold before it is checked. */
type Unchecked = FieldValue | bigint | symbol | object;

/** Whether `value` is an object, whose fields are then whatever they hold. */
function isFields(
  value: unknown,
): value is Readonly<Record<string, Unchecked>> {
  return typeof value === "object" && value !== null;
}

/**
 * The user as the pages read it: better-auth's fields, and the app's own by
 * name, which better-auth's document leaves out. Only plain values are kept:
 * an app field is a string, a number or a boolean.
 */
function accountUser(user: User): AccountUser {
  const fields: Record<string, FieldValue> = {};
  if (isFields(user)) {
    for (const [name, value] of Object.entries(user)) {
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        fields[name] = value;
      }
    }
  }
  return { ...fields, id: user.id, name: user.name, email: user.email };
}

/** The session in use, as `get-session` answers it. */
export interface AccountSession {
  /** Its id. */
  readonly id: string;
  /** Its token, which `revoke-session` names. */
  readonly token: string;
  /** The organisation the session works in, with the `organization` plugin. */
  readonly activeOrganizationId?: string | null;
}

/** Props of {@link AccountFrame}. */
export interface AccountFrameProps {
  /** The page's heading, also the tab's title. */
  title: string;
  /** A sentence under the heading. */
  intro?: ReactNode;
  /** The page, given the signed-in user and session. */
  children: (
    user: AccountUser,
    session: AccountSession,
    reload: () => void,
  ) => ReactNode;
}

/** An account page; see the module comment. */
export function AccountFrame({ title, intro, children }: AccountFrameProps) {
  const { config } = useAuth();
  const t = useText(accountText);
  const location = useLocation();
  const session = useSession();

  const nav = (
    <nav
      className="auth-account-nav"
      aria-label={t("navLabel")}
    >
      <Link
        to="/account"
        activeMatch="exact"
      >
        {t("profile")}
      </Link>
      <Link
        to="/account/security"
        activeMatch="exact"
      >
        {t("security")}
      </Link>
      <Link
        to="/account/sessions"
        activeMatch="exact"
      >
        {t("sessions")}
      </Link>
      {config.description.organization.enabled && (
        <Link
          to="/account/organizations"
          activeMatch="exact"
        >
          {t("organizations")}
        </Link>
      )}
      {config.description.twoFactor.enabled && (
        <Link
          to="/account/two-factor"
          activeMatch="exact"
        >
          {t("twoFactor")}
        </Link>
      )}
    </nav>
  );

  // A re-read (after a save, a switch of organisation) keeps the page and
  // its "saved" line: the skeleton and the retry are for the first read.
  const known = session.state.data;
  if (
    known === undefined &&
    (session.state.status === "idle" || session.state.status === "running")
  ) {
    return (
      <Page title={title}>
        <span
          ref={revealOnLeave}
          className="auth-skeleton auth-skeleton-field"
          role="status"
        >
          <span className="visually-hidden">{t("checking")}</span>
        </span>
      </Page>
    );
  }
  if (known === undefined) {
    return (
      <Page
        title={title}
        intro={t("sessionFailed")}
      >
        <Button
          variant="primary"
          className="auth-submit"
          onClick={() => void session.run()}
        >
          {t("retry")}
        </Button>
      </Page>
    );
  }
  const data = known;
  if (data === null) {
    return (
      <Page
        title={title}
        intro={t("signInFirst")}
      >
        <Link
          to={`/sign-in?${new URLSearchParams({
            [config.returnParam]: `${config.basePath}${location.path ?? "/account"}`,
          }).toString()}`}
          className="btn btn-primary auth-submit"
        >
          {t("signIn")}
        </Link>
      </Page>
    );
  }
  return (
    <Page
      title={title}
      intro={intro}
    >
      {nav}
      {children(accountUser(data.user), data.session, () => void session.run())}
    </Page>
  );
}
