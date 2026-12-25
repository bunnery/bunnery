/**
 * The sign-in pages' better-auth client: @bunnery/client's typed calls over
 * the generated route map (`routes.gen.ts`, `bun run gen:client`), at the
 * description's `authBase`. Every answer comes back as a result
 * (`undeclaredStatus: "result"`): better-auth's document declares few error
 * statuses, and a host's request defence adds its own (a CAPTCHA demand, a
 * `429`), so the pages read `error.code` rather than catching. No retry and
 * no timeout of the client's own: a sign-in is sent once, and a page's
 * `AbortSignal` ends a call.
 */
import type { Client } from "@bunnery/client";
import type { AuthUiConfig } from "../../../lib/auth/browser/config";
import type { Routes } from "./routes.gen";
import { createClient } from "@bunnery/client";
import { manifest } from "./routes.gen";

/** The typed client the pages call better-auth with. */
export type AuthApi = Client<Routes, { undeclaredStatus: "result" }>;

/** What a host adds to every call (the mount's and embed's options). */
export interface AuthApiOptions {
  /** The fetch to use. Default the global `fetch`. */
  fetch?: (request: Request) => Promise<Response>;
  /** Headers added to every call. */
  headers?: Readonly<Record<string, string>>;
  /**
   * Whether cookies go with each call. Default `"include"` when better-auth
   * is on another origin, otherwise `"same-origin"`.
   */
  credentials?: RequestInit["credentials"];
}

/** Whether `base` names another origin than the page's. */
function isCrossOrigin(base: string): boolean {
  if (base.startsWith("/")) return false;
  try {
    return new URL(base).origin !== globalThis.location?.origin;
  } catch {
    return false;
  }
}

/** Builds the client for `config`'s `authBase`. */
export function createAuthApi(
  config: Pick<AuthUiConfig, "description">,
  options: AuthApiOptions = {},
): AuthApi {
  const base = config.description.authBase;
  return createClient<Routes, { undeclaredStatus: "result" }>({
    baseUrl: base,
    manifest,
    undeclaredStatus: "result",
    retry: false,
    timeout: false,
    credentials:
      options.credentials ?? (isCrossOrigin(base) ? "include" : "same-origin"),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.headers === undefined ? {} : { headers: options.headers }),
  });
}
