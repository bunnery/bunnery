/**
 * What the sign-in pages' mount, embed and single pages share before any
 * page is drawn: the host's options checked, the configuration (given, or
 * read from `authUi()`'s `config.json`) with the host's choices applied,
 * the client's transport, and the way out to the host's callbacks. It
 * imports no page, so a single page bundles only its own.
 */
import type { MountFetch } from "../kit/mount";
import { readError } from "@bunnery/contract";
import type { AuthUiConfig } from "../../lib/auth/browser/config.ts";
import type { AuthMountOptions } from "../../lib/auth/mount.ts";
import type { AuthApiOptions } from "./api/client";
import type { LeaveReason } from "./context";
import { configLayout, requireString } from "../kit/mount";
import { normalizeBasePath } from "../kit/routing";
import { resolveMountTheme } from "../../lib/kit/browser/mount.ts";
import { parseAuthUiConfig } from "./config";
import { leaveFor } from "./flow";

/**
 * Checks a host's options before anything is mounted, as `fn` (the mount
 * function's or the embed component's name) in its `TypeError`s: exactly one
 * of `config` and `configUrl`, a `config` the pages can read, and functions
 * where callbacks go. Returns the base path the pages route under.
 */
export function checkAuthOptions(
  options: AuthMountOptions,
  fn: string,
): string {
  if (typeof options !== "object" || options === null) {
    throw new TypeError(`${fn}: options must be an object`);
  }
  const { config, configUrl } = options;
  const hasConfig = options.config !== undefined;
  const hasUrl = options.configUrl !== undefined;
  if (hasConfig === hasUrl) {
    throw new TypeError(
      `${fn}: give exactly one of config (authUi()'s configuration) and configUrl (its config.json)`,
    );
  }
  if (hasUrl) requireString(options, "configUrl", fn);
  if (hasConfig) {
    try {
      parseAuthUiConfig(options.config);
    } catch (error) {
      throw new TypeError(
        `${fn}: config is not authUi()'s configuration: ${readError(error).message}`,
      );
    }
  }
  for (const key of ["onSignedIn", "onSignedOut"] as const) {
    if (options[key] !== undefined && typeof options[key] !== "function") {
      throw new TypeError(`${fn}: ${key} must be a function`);
    }
  }
  if (options.authBase !== undefined) requireString(options, "authBase", fn);
  if (options.basePath !== undefined) {
    return normalizeBasePath(requireString(options, "basePath", fn));
  }
  if (config !== undefined) return normalizeBasePath(config.basePath);
  // Unknown until config.json is read: the pages route under the address
  // it is read from (`/auth/config.json` → `/auth`).
  return normalizeBasePath(
    new URL(configUrl!, "http://base.invalid").pathname.replace(
      /\/config\.json$/,
      "",
    ),
  );
}

/**
 * The pages' configuration inside a mount: `authUi()`'s, with what the host
 * decides instead (where the pages route, better-auth's address, the scheme
 * and layout, the shell).
 */
export function mountedConfig(
  served: AuthUiConfig,
  options: AuthMountOptions,
  basePath: string,
  shell: AuthUiConfig["shell"],
): AuthUiConfig {
  return {
    ...served,
    basePath,
    description:
      options.authBase === undefined
        ? served.description
        : { ...served.description, authBase: options.authBase },
    theme: resolveMountTheme(options.theme ?? "inherit", options.themeSource),
    layout: configLayout(options),
    shell,
  };
}

/** The pages' way out of a mount: the host's callback for the reason, else a page load. */
export function mountLeave(
  options: AuthMountOptions,
): (target: string, reason: LeaveReason) => void {
  return (target, reason) => {
    const host =
      reason === "signed-in" ? options.onSignedIn : options.onSignedOut;
    if (host === undefined) leaveFor(target);
    else host({ target });
  };
}

/** The better-auth client's transport over the kit's fetch (the host's `fetch`, `headers` and `encryptor`). */
export function authClient(
  fetch: MountFetch,
  credentials: RequestCredentials | undefined,
): AuthApiOptions {
  return {
    fetch: async (request) =>
      fetch(request.url, {
        method: request.method,
        headers: Object.fromEntries(request.headers.entries()),
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : await request.text(),
        credentials: request.credentials,
        signal: request.signal,
      }),
    ...(credentials === undefined ? {} : { credentials }),
  };
}

/** The pages' configuration: the host's `config`, or `authUi()`'s `config.json` read from `configUrl`. */
export async function loadAuthConfig(
  options: AuthMountOptions,
  client: AuthApiOptions,
  signal: AbortSignal,
): Promise<AuthUiConfig> {
  if (options.config !== undefined) return options.config;
  const response = await (client.fetch ?? globalThis.fetch)(
    new Request(new URL(options.configUrl!, location.href), {
      headers: { accept: "application/json" },
      credentials: client.credentials ?? "same-origin",
      signal,
    }),
  );
  if (!response.ok) throw new Error(`config.json answered ${response.status}`);
  return parseAuthUiConfig(await response.json());
}
