/**
 * `@bunnery/ui/auth/embed`'s types: the sign-in pages as a React component
 * for a host's own React 19 app, rendered by the host's React rather than a
 * bundled copy. The runtime is the TSX source `app/auth/embed.ts`, which the
 * host's bundler builds; this file only declares it. It needs the optional
 * peers `react`, `react-dom` and `@bunnery/client`, which the app's source
 * imports. Link `@bunnery/ui/auth/mount.css` for its pages, as for the mount.
 * A CAPTCHA needs the optional peer `@bunnery/security` as well, which the
 * host imports itself (the `captcha` prop).
 */
import type { JsonValue } from "@bunnery/contract";
import type { ReactNode } from "react";
import type { AuthUiConfig } from "./browser/config";
import type { AuthLeaveDetail, AuthMountOptions } from "./mount";

/**
 * What the `captcha` prop's import gives: `@bunnery/security`'s browser
 * CAPTCHA entry (its widgets, and the refusal's reader).
 */
export type AuthCaptchaModule = Pick<
  typeof import("@bunnery/security/challenge/browser"),
  | "turnstileLoader"
  | "hcaptchaLoader"
  | "recaptchaLoader"
  | "powLoader"
  | "isCaptchaProblem"
>;

/** The props of {@link AuthUi} and {@link AuthUiProvider} that draw a CAPTCHA. */
export interface AuthCaptchaProps {
  /**
   * Loads `@bunnery/security`'s browser CAPTCHA entry, for the widgets the
   * pages draw when a request needs a token (better-auth's `captcha`
   * plugin, or a request defence's refusal):
   * `captcha={() => import("@bunnery/security/challenge/browser")}`. It is
   * called the first time a request needs one, so the host's bundler puts
   * the widgets in a chunk of their own. Without it, the forms better-auth
   * asks a CAPTCHA for are refused. The host's CSP must let the widget's
   * scripts and frames load. Read once, when it mounts.
   */
  captcha?: () => Promise<AuthCaptchaModule>;
}

/**
 * What {@link AuthUi} takes: the mount's options ({@link AuthMountOptions}),
 * and `location` for a host whose router owns history. The configuration
 * (`config` or `configUrl`), `basePath`, `authBase`, the transport (`fetch`,
 * `headers`, `credentials`, `encryptor`), `shell`, `layout` and the
 * language's `fallbackLocale`, `locales` and `messages` are read once, when
 * it mounts (give it a new `key` to change them); `theme`, `themeSource`,
 * `location` and the callbacks are read on each render, and a new `locale`
 * switches the language as a mount's `setLocale()` does.
 */
export interface AuthUiProps extends AuthMountOptions, AuthCaptchaProps {
  /**
   * The full path the host's router is at (`location.pathname`, with or
   * without the query), read with `onNavigate`: the pages show it on each
   * render where it changed, as the mount's `navigate()` would. Ignored
   * without `onNavigate`, when the pages move the page's own history.
   * Default: the page's address when it mounts.
   */
  location?: string;
}

/**
 * The sign-in pages, rendered by the host's React where the host places
 * them: in a `<div data-bun-ui="auth">` that `mount.css` styles, with their
 * own router. Without `onNavigate` they move the page's history
 * (`pushState`); with it, they hand each move to `onNavigate` and follow
 * `location`. Outside `basePath` they render their root and nothing in it.
 * Unmounting closes everything they opened: requests, timers and listeners.
 *
 * @throws A `TypeError` when it first renders, for neither or both of `config` and `configUrl`, a `config` that is not `authUi()`'s, a bad `fetch` or `encryptor`, or a callback that is not a function.
 */
export declare function AuthUi(props: AuthUiProps): ReactNode;

/**
 * The sign-in pages' own pages, by name: where a single page's links lead
 * (its "Create one", "Forgot your password?", the next step of a sign-in).
 */
export type AuthPageName =
  | "signIn"
  | "signUp"
  | "checkEmail"
  | "forgotPassword"
  | "resetPassword"
  | "verifyEmail"
  | "signOut"
  | "twoFactor"
  | "twoFactorSetup"
  | "magicLink"
  | "emailCode"
  | "account"
  | "accountSecurity"
  | "accountSessions"
  | "organizations"
  | "confirm";

/**
 * Where a single page's links lead, by page: the host's own routes
 * (`{ signUp: "/register" }`). The query a link carries (`returnTo`, a
 * token) is kept. A page with no entry is `authUi()`'s own, under
 * `basePath`.
 */
export type AuthUiHrefs = Partial<Record<AuthPageName, string>>;

/** What {@link AuthUiProvider} takes: the mount's options, the links, and the host's own layout. */
export interface AuthUiProviderProps
  extends AuthMountOptions, AuthCaptchaProps {
  /** Where the single pages' links lead, by page. Default: `authUi()`'s pages under `basePath`. */
  hrefs?: AuthUiHrefs;
  /** The host's layout, with the single pages somewhere in it. */
  children?: ReactNode;
}

/**
 * The configuration and the session the single pages share, for a host
 * that puts one sign-in page inside its own layout. It reads the
 * configuration once (`config`, or `configUrl`), and the session once it
 * has it and again after every sign-in and sign-out. It draws nothing
 * itself: each single page draws in its own `<div data-bun-ui="auth">`,
 * titled with an `h2` under the host's heading, leaving the tab's title
 * alone. Its options are read once, when it first renders, as
 * {@link AuthUi}'s are.
 *
 * @throws A `TypeError` when it first renders, as {@link AuthUi} does.
 */
export declare function AuthUiProvider(props: AuthUiProviderProps): ReactNode;

/** What every single page takes. */
export interface AuthPageProps {
  /** Called when the person has signed in on this page, in place of the provider's `onSignedIn`. Default: the provider's, else a page load to `target`. */
  onSignedIn?: (detail: AuthLeaveDetail) => void;
}

/** What {@link AcceptInvitation} takes. */
export interface AcceptInvitationProps extends AuthPageProps {
  /** The invitation's id, from the link the organization plugin e-mailed. */
  invitationId: string;
}

/** The signed-in person, as better-auth's `/get-session` answers. */
export interface AuthUiSession {
  /** The person: better-auth's user, with the app's own fields. */
  readonly user: {
    /** The user's id. */
    readonly id: string;
    /** The name. */
    readonly name: string;
    /** The e-mail address. */
    readonly email: string;
    /** Whether the address is confirmed. */
    readonly emailVerified: boolean;
    /** The app's own fields, and the rest better-auth keeps. */
    readonly [field: string]: JsonValue;
  };
  /** This device's session. */
  readonly session: {
    /** The session's id. */
    readonly id: string;
    /** The rest better-auth keeps (`expiresAt`, `activeOrganizationId`, …). */
    readonly [field: string]: JsonValue;
  };
}

/** What {@link useAuthUi} returns. */
export interface AuthUiState {
  /** `"loading"` until the configuration and the first session are read, `"failed"` when the configuration could not be. */
  readonly status: "loading" | "ready" | "failed";
  /** The signed-in person, `null` when nobody is (or while it is not yet known). */
  readonly session: AuthUiSession | null;
  /** The instance's sign-in methods (better-auth's description), `null` until read. */
  readonly description: AuthUiConfig["description"] | null;
  /** Reads the session again. */
  readonly refresh: () => Promise<void>;
  /** Signs out (better-auth's `/sign-out`), then reads the session again. Resolves `false` when better-auth refused. */
  readonly signOut: () => Promise<boolean>;
}

/**
 * The session, the description, `refresh()` and `signOut()`, for a host's
 * own header beside the single pages.
 *
 * @throws An `Error` outside an {@link AuthUiProvider}.
 */
export declare function useAuthUi(): AuthUiState;

/** The sign-in form (`/sign-in`): the methods the instance has. */
export declare function SignInForm(props: AuthPageProps): ReactNode;
/** The sign-up form (`/sign-up`). */
export declare function SignUpForm(props: AuthPageProps): ReactNode;
/** The forgotten-password form (`/forgot-password`). */
export declare function ForgotPasswordForm(props: AuthPageProps): ReactNode;
/** The new-password form (`/reset-password`), reading the link's `token` from the page's query. */
export declare function ResetPasswordForm(props: AuthPageProps): ReactNode;
/** The e-mail confirmation page (`/verify-email`), reading the link's query. */
export declare function VerifyEmail(props: AuthPageProps): ReactNode;
/** The second-step form (`/two-factor`). */
export declare function TwoFactorForm(props: AuthPageProps): ReactNode;
/** The authenticator setup (`/account/two-factor`). */
export declare function TwoFactorSetup(props: AuthPageProps): ReactNode;
/** The sign-in-by-link form (`/sign-in/link`). */
export declare function MagicLinkForm(props: AuthPageProps): ReactNode;
/** The profile page (`/account`). */
export declare function AccountProfile(props: AuthPageProps): ReactNode;
/** The security page (`/account/security`). */
export declare function AccountSecurity(props: AuthPageProps): ReactNode;
/** The devices page (`/account/sessions`). */
export declare function AccountSessions(props: AuthPageProps): ReactNode;
/** The organisations page (`/account/organizations`). */
export declare function Organizations(props: AuthPageProps): ReactNode;
/**
 * "Confirm it's you" (`/confirm`): the password, then an authenticator's
 * code, over the step-up handler the `stepUp` option names, back to the
 * `returnTo` page once confirmed; without one, or for an account that signs
 * in without a password, it offers to sign in again.
 */
export declare function ConfirmIdentity(props: AuthPageProps): ReactNode;
/** One invitation (`/accept-invitation/:id`), accepted or declined. */
export declare function AcceptInvitation(
  props: AcceptInvitationProps,
): ReactNode;

export type { AuthLeaveDetail, AuthMountOptions } from "./mount";
export type { AuthUiConfig } from "./browser/config";
export type {
  HostColorScheme,
  MountLayoutOptions,
  MountOptions,
  MountTheme,
  UiShell,
} from "../kit/browser/mount";
