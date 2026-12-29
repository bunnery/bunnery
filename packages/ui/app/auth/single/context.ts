/**
 * What an `AuthUiProvider` gives its single pages and `useAuthUi()`: the
 * configuration and the client once read, the session, and the ways out
 * and between pages (`./core.tsx` makes it).
 */
import type { AuthUiConfig } from "../../../lib/auth/browser/config.ts";
import type {
  AuthUiProviderProps,
  AuthUiSession,
  AuthUiState,
} from "../../../lib/auth/embed.ts";
import type { AuthLeaveDetail } from "../../../lib/auth/mount.ts";
import type { AuthApi } from "../api/client";
import type { LeaveReason } from "../context";
import type { CaptchaGate } from "../captcha/gate";
import { createContext, use } from "react";

/** Where a provider is: the configuration and the client, once read. */
export interface ProviderReady {
  /** The configuration, with the host's choices applied. */
  readonly config: AuthUiConfig;
  /** The better-auth client over the host's transport. */
  readonly api: AuthApi;
  /** The CAPTCHA gate the client sends through. */
  readonly captcha: CaptchaGate;
  /** The host's transport, for the calls beside better-auth's (the step-up handler's). */
  readonly fetch?: (request: Request) => Promise<Response>;
}

/** What a provider gives its pages and `useAuthUi()`. */
export interface ProviderValue {
  /** The options the pages render with (the host's, less the provider's own). */
  readonly embedOptions: AuthUiProviderProps;
  /** Where `authUi()`'s pages are. */
  readonly basePath: string;
  /** The configuration and the client, or where reading them is. */
  readonly ready: ProviderReady | null;
  /** Whether reading the configuration failed. */
  readonly failed: boolean;
  /** Reads the configuration again after a failure. */
  readonly retry: () => void;
  /** The session, `undefined` until first read. */
  readonly session: AuthUiSession | null | undefined;
  /** Reads the session again. */
  readonly refresh: () => Promise<void>;
  /** Signs out, then reads the session again. */
  readonly signOut: () => Promise<boolean>;
  /** A page's way out: the page's `onSignedIn`, the provider's callback for the reason, else a page load. */
  readonly leave: (
    target: string,
    reason: LeaveReason,
    onSignedIn: ((detail: AuthLeaveDetail) => void) | undefined,
  ) => void;
  /** A page's move to another page: the host's `hrefs` entry for it, through `onNavigate` or a page load. */
  readonly go: (url: string, replace: boolean) => void;
}

/** Carries {@link ProviderValue}. */
export const ProviderContext = createContext<ProviderValue | null>(null);

/** The provider's value, or a clear error for `name` outside one. */
export function useProvider(name: string): ProviderValue {
  const value = use(ProviderContext);
  if (value === null) {
    throw new Error(`${name} must be used inside an <AuthUiProvider>`);
  }
  return value;
}

/** See `lib/auth/embed.ts`. */
export function useAuthUi(): AuthUiState {
  const provider = useProvider("useAuthUi");
  return {
    status: provider.failed
      ? "failed"
      : provider.ready === null || provider.session === undefined
        ? "loading"
        : "ready",
    session: provider.session ?? null,
    description: provider.ready?.config.description ?? null,
    refresh: provider.refresh,
    signOut: provider.signOut,
  };
}
