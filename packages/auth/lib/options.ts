/**
 * The options every mount shares, resolved once, and the checks of the app's
 * better-auth configuration that end in a warning. Nothing here changes the
 * app's configuration: it is read, never written.
 */
import type { LogFields, Logger } from "@bunnery/common";
import { ConfigError } from "@bunnery/common/lib/errors";
import { resolveLogger } from "@bunnery/common/lib/logging";
import type { AuthInstance, BunAuthOptions } from "./types";
import { isObjectValue } from "./read";

/** The header @bunnery/auth sets to the client's address, unless told otherwise. */
export const DEFAULT_CLIENT_IP_HEADER = "x-bun-auth-client-ip";

/** better-auth's own default base path. */
export const BETTER_AUTH_BASE_PATH = "/api/auth";

/** An HTTP header name (RFC 9110 `token`). */
const HEADER_NAME = /^[!#$%&'*+.^`|~\w-]+$/;

/** The kinds of warning @bunnery/auth logs, each at most once per mount. */
export type WarningKind =
  | "error-handling"
  | "client-address"
  | "body-bytes"
  | "rate-limit"
  | "impersonation-chain"
  | "sealed-sign-in"
  | "account-enumeration"
  | "error-page"
  | "reset-without-sender"
  | "change-email-without-sender"
  | "field-without-placeholder"
  | "unvalidated-field"
  | "double-captcha";

/** {@link BunAuthOptions}, resolved. */
export interface ResolvedAuthOptions {
  /** The path the handler answers under, without a trailing slash. */
  readonly basePath: string;
  /** The client-address header, lower case. */
  readonly clientIpHeader: string;
  /** Whether warnings are logged. */
  readonly warn: boolean;
  /** Where warnings and errors go, named `bun-auth`. */
  readonly logger: Logger;
}

/** Throws @bunnery/common's `ConfigError` unless `auth` looks like a better-auth instance. */
export function assertAuthInstance<TAuth>(auth: TAuth, where: string): void {
  if (
    !isObjectValue(auth) ||
    !("handler" in auth) ||
    typeof auth.handler !== "function" ||
    !("api" in auth) ||
    !isObjectValue(auth.api) ||
    !("getSession" in auth.api) ||
    typeof auth.api.getSession !== "function" ||
    !("options" in auth) ||
    typeof auth.options !== "object"
  ) {
    throw new ConfigError(
      `${where}: auth must be the instance betterAuth({...}) returns`,
      { received: typeof auth },
    );
  }
}

/** The path of better-auth's base URL, as better-auth works it out. */
export function instanceBasePath(auth: AuthInstance): string {
  const { baseURL, basePath } = auth.options;
  if (typeof baseURL === "string") {
    try {
      const path = trimSlashes(new URL(baseURL).pathname);
      if (path !== "") return path;
    } catch {
      // better-auth refuses it itself, on its first request.
    }
  }
  if (typeof basePath === "string" && basePath !== "" && basePath !== "/") {
    return trimSlashes(basePath.startsWith("/") ? basePath : `/${basePath}`);
  }
  return BETTER_AUTH_BASE_PATH;
}

/** `path` without trailing slashes (`""` for the root). */
function trimSlashes(path: string): string {
  return path.replace(/\/+$/, "");
}

/** Checks and resolves `options`; `fallbackLogger` is used when none is given. */
export function resolveOptions(
  auth: AuthInstance,
  options: BunAuthOptions | undefined,
  where: string,
  fallbackLogger?: Logger,
): ResolvedAuthOptions {
  const basePath = options?.basePath ?? instanceBasePath(auth);
  if (typeof basePath !== "string" || !basePath.startsWith("/")) {
    throw new ConfigError(`${where}: basePath must be a path starting with /`, {
      basePath,
    });
  }
  const header = options?.clientIpHeader ?? DEFAULT_CLIENT_IP_HEADER;
  if (typeof header !== "string" || !HEADER_NAME.test(header)) {
    throw new ConfigError(`${where}: clientIpHeader must be a header name`, {
      clientIpHeader: header,
    });
  }
  const warn = options?.warn ?? true;
  if (typeof warn !== "boolean") {
    throw new ConfigError(`${where}: warn must be a boolean`, { warn });
  }
  const logger = resolveLogger(options?.logger, fallbackLogger).child(
    {},
    { name: "bun-auth" },
  );
  return {
    basePath: trimSlashes(basePath) || "/",
    clientIpHeader: header.toLowerCase(),
    warn,
    logger,
  };
}

/** Whether `auth` hands its internal errors to the host (`onAPIError.throw`). */
export function throwsErrors(auth: AuthInstance): boolean {
  return auth.options.onAPIError?.throw === true;
}

/**
 * Logs each warning once: a set per mount. With `once`, once per that
 * value (a path) instead of once per kind.
 */
export function createWarner(
  options: ResolvedAuthOptions,
): (
  kind: WarningKind,
  message: string,
  fields?: LogFields,
  once?: string,
) => void {
  const warned = new Set<string>();
  return (kind, message, fields, once) => {
    const key = once === undefined ? kind : `${kind} ${once}`;
    if (!options.warn || warned.has(key)) return;
    warned.add(key);
    options.logger.warn(message, { warning: kind, ...fields });
  };
}

/**
 * The warnings the instance's options call for, known at mount: errors that
 * never reach the host, and a client address read from a header @bunnery/auth does
 * not set.
 */
export function configurationWarnings(
  auth: AuthInstance,
  options: ResolvedAuthOptions,
): Array<[WarningKind, string, LogFields]> {
  const found: Array<[WarningKind, string, LogFields]> = [];
  if (!throwsErrors(auth)) {
    found.push([
      "error-handling",
      "@bunnery/auth: better-auth answers an internal error with an empty 500 and " +
        "prints it to the console, out of reach of this app's error handlers " +
        "and logger. Set onAPIError: { throw: true } in betterAuth({...}) to " +
        "hand it to them.",
      {},
    ]);
  }
  const ip = auth.options.advanced?.ipAddress;
  if (ip?.disableIpTracking !== true) {
    const headers = (ip?.ipAddressHeaders ?? ["x-forwarded-for"]).map(
      (header) => header.toLowerCase(),
    );
    const others = headers.filter(
      (header) => header !== options.clientIpHeader,
    );
    if (others.length > 0 || headers.length === 0) {
      found.push([
        "client-address",
        `@bunnery/auth: better-auth reads the client's address from ${others.join(", ") || "no header"}, ` +
          `which a client can send itself, for its rate limiter and the ` +
          `session's ipAddress. @bunnery/auth sets ${options.clientIpHeader} to ` +
          `the address @bunnery/common resolved: set advanced: { ipAddress: { ` +
          `ipAddressHeaders: ["${options.clientIpHeader}"] } } in betterAuth({...}).`,
        { ipAddressHeaders: headers, expected: options.clientIpHeader },
      ]);
    }
  }
  const chain = impersonationChain(auth);
  if (chain.length > 0) {
    found.push([
      "impersonation-chain",
      `@bunnery/auth: the admin plugin lets an admin impersonate another admin ` +
        `(${chain.join("; ")}). In a chained impersonation (admin X ` +
        `impersonates admin Y, then a user) better-auth records only Y as ` +
        `impersonatedBy, so authOperator's realActor names Y and ` +
        `@bunnery/security's two-person check cannot see X. Leave ` +
        `allowImpersonatingAdmins off and no role granting ` +
        `impersonate-admins unless you need it.`,
      { allowedBy: chain },
    ]);
  }
  return found;
}

/**
 * What in the admin plugin's options lets one admin impersonate another
 * (better-auth's `impersonate-user` checks `allowImpersonatingAdmins`, then
 * the caller's `impersonate-admins` permission, which every `adminUserIds`
 * entry holds): one line each, empty when nothing does or the plugin is
 * absent. The default roles do not grant it.
 */
function impersonationChain(auth: AuthInstance): string[] {
  const admin = (auth.options.plugins ?? []).find(
    (plugin) => plugin.id === "admin",
  );
  return admin === undefined ? [] : readImpersonationChain(admin.options);
}

/** {@link impersonationChain}'s lines, read from the admin plugin's options as given. */
function readImpersonationChain(options: unknown): string[] {
  const found: string[] = [];
  if (!isObjectValue(options)) return found;
  if (
    "allowImpersonatingAdmins" in options &&
    options.allowImpersonatingAdmins === true
  ) {
    found.push("allowImpersonatingAdmins: true");
  }
  const roles = "roles" in options ? options.roles : undefined;
  if (isObjectValue(roles)) {
    for (const name of Object.keys(roles)) {
      if (
        readGrantsImpersonation(
          Object.getOwnPropertyDescriptor(roles, name)?.value,
        ) === true
      ) {
        found.push(`the role "${name}" grants impersonate-admins`);
      }
    }
  }
  const adminUserIds = "adminUserIds" in options ? options.adminUserIds : [];
  if (Array.isArray(adminUserIds) && adminUserIds.length > 0) {
    found.push(
      "adminUserIds hold every permission, impersonate-admins included",
    );
  }
  return found;
}

/**
 * Whether a better-auth access-control role grants `impersonate-admins`:
 * its `authorize` asked, and its answer's `success` read; `undefined` for
 * a value that is not such a role.
 */
function readGrantsImpersonation(role: unknown): boolean | undefined {
  if (
    !isObjectValue(role) ||
    !("authorize" in role) ||
    typeof role.authorize !== "function"
  ) {
    return undefined;
  }
  return isGranted(
    Reflect.apply(role.authorize, role, [{ user: ["impersonate-admins"] }]),
  );
}

/** Whether a role's `authorize` answered `{ success: true }`. */
function isGranted(answer: unknown): answer is { success: true } {
  return (
    isObjectValue(answer) && "success" in answer && answer.success === true
  );
}

/** The rate-limit warning: better-auth's limiter and another on the same request. */
export function rateLimitWarning(other: string): string {
  return (
    `@bunnery/auth: better-auth's own rate limiter is on, and ${other} also ` +
    `counted this request, so a sign-in is counted twice, by two rules ` +
    `(better-auth's keyed by its own reading of the client). Let one own ` +
    `the limits: set rateLimit: { enabled: false } in betterAuth({...}).`
  );
}
