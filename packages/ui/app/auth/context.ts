/** What every page reads: the configuration and the better-auth client. */
import type { AuthUiConfig } from "../../lib/auth/browser/config";
import type { AuthApi } from "./api/client";
import { createContext, use } from "react";

/** The pages' shared values. */
export interface AuthContextValue {
  /** The configuration `authUi()` resolved. */
  readonly config: AuthUiConfig;
  /** The typed better-auth client. */
  readonly api: AuthApi;
}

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
