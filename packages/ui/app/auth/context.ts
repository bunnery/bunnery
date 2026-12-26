/** What every page reads: the configuration and the better-auth client. */
import type { AuthUiConfig } from "../../lib/auth/browser/config";
import type { AuthApi } from "./api/client";
import type { CaptchaGate } from "./captcha/gate";
import { createContext, use } from "react";

/** The pages' shared values. */
export interface AuthContextValue {
  /** The configuration `authUi()` resolved. */
  readonly config: AuthUiConfig;
  /** The typed better-auth client. */
  readonly api: AuthApi;
  /** The CAPTCHA gate the client sends through, whose slots the forms draw. Unset in tests that build the client alone. */
  readonly captcha?: CaptchaGate;
  /**
   * How the pages leave for where the person goes next: once signed in, or
   * once signed out. Unset, a full page load (`location.assign`); a mount
   * or embed hands it to the host.
   */
  readonly leave?: (target: string, reason: LeaveReason) => void;
  /**
   * One page inside a host's own layout (`<SignInForm>` and the others):
   * the page leaves the tab's title alone and titles itself with an `h2`,
   * under the host's own heading.
   */
  readonly single?: boolean;
  /**
   * The transport for the pages' calls beside better-auth's (the step-up
   * handler's, for "Confirm it's you"): the host's in a mount or embed, a
   * test's fake. Unset, the global `fetch`.
   */
  readonly fetch?: (request: Request) => Promise<Response>;
}

/** Why the pages leave: someone signed in (or went on from a signed-in page), or signed out. */
export type LeaveReason = "signed-in" | "signed-out";

/** Carries {@link AuthContextValue}. */
export const AuthContext = createContext<AuthContextValue | null>(null);

/** The pages' shared values, or a clear error outside the app. */
export function useAuth(): AuthContextValue {
  const value = use(AuthContext);
  if (value === null) {
    throw new Error("useAuth must be used inside the sign-in pages' app");
  }
  return value;
}
