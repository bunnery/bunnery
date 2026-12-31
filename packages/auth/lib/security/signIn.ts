/**
 * `authSignInProfiles`: better-auth's sign-in routes marked with
 * @bunnery/security's route profiles, and the attempted username read for its
 * `identify()`, so @bunnery/security's login defences count better-auth's
 * sign-ins per address and account.
 *
 * better-auth's routes are one mounted handler, which @bunnery/security's route
 * stage cannot see a profile on, so the markers are routes of their own: a
 * router of `POST` routes at better-auth's paths, each holding the profile
 * and calling `next()`, which the route stage finds among the matched
 * routes wherever the router is mounted. They answer nothing; better-auth's
 * handler still does.
 */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import { BunRouter } from "@bunnery/common";
import { isArray } from "@bunnery/common/lib/utils/native";
import { ConfigError } from "@bunnery/common/lib/errors";
import { assertAuthInstance, instanceBasePath } from "../options";
import { isSealed, markReadSealed } from "../sealed";
import type { AuthInstance } from "../types";
import { loadSecurityProfile } from "./load";

/** A @bunnery/security profile name (its built-in ones). */
export type SignInProfileName = "login" | "mfa" | "otp" | "reset" | "signup";

/**
 * The routes marked by default, relative to better-auth's base path: the
 * sign-ins (e-mail, username, phone number) as `login`, the two-factor
 * verifications as `mfa`, the e-mail and phone-number OTP sends as `otp`,
 * the password-reset request as `reset`. Only those the instance serves
 * (its plugins) are marked.
 */
export const DEFAULT_SIGN_IN_PROFILES: Readonly<
  Record<string, SignInProfileName>
> = Object.freeze({
  "/sign-in/email": "login",
  "/sign-in/username": "login",
  "/sign-in/phone-number": "login",
  "/two-factor/verify-totp": "mfa",
  "/two-factor/verify-otp": "mfa",
  "/two-factor/verify-backup-code": "mfa",
  "/email-otp/send-verification-otp": "otp",
  "/phone-number/send-otp": "otp",
  "/request-password-reset": "reset",
});

/** Options for {@link authSignInProfiles}. */
export interface AuthSignInProfilesOptions {
  /**
   * The path better-auth is mounted under, as `mountAuth`'s `basePath`.
   * Default the instance's own (its `baseURL`'s path, else its `basePath`,
   * else `/api/auth`).
   */
  readonly basePath?: string;
  /**
   * Routes to add or change, relative to the base path (`"/sign-in/social": "login"`),
   * or `false` to leave a default one unmarked. Merged over
   * {@link DEFAULT_SIGN_IN_PROFILES}; a route given here is marked whether
   * or not the instance serves it.
   */
  readonly routes?: Readonly<Record<string, SignInProfileName | false>>;
}

/** What a sign-in request tells @bunnery/security about the attempt: fields of its `SecurityIdentity`. */
export interface SignInIdentity {
  /** The login identifier attempted (on a `login`, `mfa` or `signup` route): the body's `username`, else `email`, else `phoneNumber`. */
  readonly username?: string;
  /** Where an `otp` route sends its code, or a `reset` route its link: the body's `email`, else `phoneNumber`. */
  readonly destination?: string;
}

/** What {@link authSignInProfiles} returns. */
export interface AuthSignInProfiles {
  /**
   * The marker routes: mount it on the router @bunnery/security is installed on
   * (`app.use(profiles.router)`), before or after `mountAuth`.
   */
  readonly router: BunRouter;
  /**
   * For `createSecurity`'s `identify`: on a marked route, the attempted
   * username, or the destination of an `otp` code or a `reset` link, read
   * from the body through `req.webRequest()` (better-auth still gets the body); `undefined`
   * elsewhere, and for a body that is still encrypted: with
   * `encryptedRoute()`, register it on the base path before
   * `installSecurity()`, so the body is open by the time this reads it
   * (`mountAuth` warns, once, about a sign-in read while encrypted).
   * Combine it with the app's own identity:
   * `identify: async (req) => ({ ...(await profiles.identify(req)), user: … })`.
   */
  readonly identify: (req: BunRequest) => Promise<SignInIdentity | undefined>;
  /** The marked routes, `"POST /api/auth/sign-in/email"` → `"login"`. */
  readonly routes: ReadonlyMap<string, SignInProfileName>;
}

/** The profile names `routes` may use. */
const NAMES = new Set<string>(["login", "mfa", "otp", "reset", "signup"]);

/** The paths `auth.api`'s endpoints serve. */
function servedPaths(auth: AuthInstance): Set<string> {
  const paths = new Set<string>();
  for (const name of Object.keys(auth.api)) {
    const path = readPath(
      Object.getOwnPropertyDescriptor(auth.api, name)?.value,
    );
    if (path !== undefined) paths.add(path);
  }
  return paths;
}

/** The `path` an `auth.api` endpoint serves, when it has one. */
function readPath(endpoint: unknown): string | undefined {
  return (typeof endpoint === "object" || typeof endpoint === "function") &&
    endpoint !== null &&
    "path" in endpoint &&
    typeof endpoint.path === "string"
    ? endpoint.path
    : undefined;
}

/** `path` with one leading slash and no trailing one. */
function normalise(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/** The first non-empty string among `fields` of `body`. */
function firstString(
  body: object,
  fields: readonly string[],
): string | undefined {
  for (const field of fields) {
    const value = readText(Object.getOwnPropertyDescriptor(body, field)?.value);
    if (value !== undefined && value.trim() !== "") return value;
  }
  return undefined;
}

/** The request as received, waiting out a read in progress (as `mountAuth` does). */
async function receivedRequest(req: BunRequest): Promise<Request> {
  try {
    return req.webRequest();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    await req.ready();
    return req.webRequest();
  }
}

/** A JSON or form body's fields, or `undefined` when it has none to read. */
async function bodyFields(req: BunRequest): Promise<object | undefined> {
  const request = await receivedRequest(req);
  if (isSealed(request)) {
    // Still encrypted: nothing to read, and the mount warns about it.
    markReadSealed(req);
    return undefined;
  }
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  try {
    if (type.includes("json")) {
      return readFields(await request.json());
    }
    if (type.includes("application/x-www-form-urlencoded")) {
      return Object.fromEntries(new URLSearchParams(await request.text()));
    }
  } catch {
    // A body better-auth will refuse itself: nothing to identify.
  }
  return undefined;
}

/**
 * Marks better-auth's sign-in routes with @bunnery/security's route profiles
 * (`securityProfile("login")` and the rest), so its login defences (per
 * attempted username, device cookies, credential stuffing, password
 * spraying) apply to better-auth's sign-ins, and reads the attempted
 * username for its `identify`. better-auth answers a wrong password and a
 * missing account alike (`401`, the same body and timing, measured), which
 * @bunnery/security counts as a failure with nothing more. Needs
 * `@bunnery/security` installed (a `ConfigError` otherwise).
 *
 * ```ts
 * const signIn = authSignInProfiles(auth);
 * const security = createSecurity<BunRequest>({ policy, secret, identify: signIn.identify });
 * await installSecurity(app, security);
 * app.use(signIn.router);
 * mountAuth(app, auth);
 * ```
 */
export function authSignInProfiles(
  auth: AuthInstance,
  options: AuthSignInProfilesOptions = {},
): AuthSignInProfiles {
  const where = "authSignInProfiles()";
  assertAuthInstance(auth, where);
  const base =
    options.basePath === undefined
      ? instanceBasePath(auth)
      : normalise(options.basePath);
  if (typeof base !== "string" || base === "/") {
    throw new ConfigError(`${where}: basePath must be a path under the root`, {
      basePath: options.basePath,
    });
  }
  const served = servedPaths(auth);
  const wanted = new Map<string, SignInProfileName>();
  for (const [path, name] of Object.entries(DEFAULT_SIGN_IN_PROFILES)) {
    if (served.has(path)) wanted.set(path, name);
  }
  for (const [path, name] of Object.entries(options.routes ?? {})) {
    const route = normalise(path);
    if (name === false) {
      wanted.delete(route);
    } else if (typeof name === "string" && NAMES.has(name)) {
      wanted.set(route, name);
    } else {
      throw new ConfigError(
        `${where}: routes["${path}"] must be one of ${[...NAMES].join(", ")}, or false`,
        { route: path, profile: name },
      );
    }
  }

  const securityProfile = loadSecurityProfile(where);
  const router = new BunRouter();
  const routes = new Map<string, SignInProfileName>();
  const byPath = new Map<string, SignInProfileName>();
  const pass = (_req: BunRequest, _res: BunResponse, next: NextFunction) => {
    next();
  };
  for (const [path, name] of wanted) {
    const full = `${base}${path}`;
    // A marker, not an endpoint: better-auth answers the request, so it
    // stays out of the OpenAPI document and the typed client.
    router.post(full, securityProfile(name), pass).describe({ hidden: true });
    routes.set(`POST ${full}`, name);
    byPath.set(full, name);
  }

  return {
    router,
    routes,
    async identify(req) {
      if (req.method !== "POST") return undefined;
      const name = byPath.get(normalise(req.path));
      if (name === undefined) return undefined;
      const body = await bodyFields(req);
      if (body === undefined) return undefined;
      if (name === "otp" || name === "reset") {
        const destination = firstString(body, ["email", "phoneNumber"]);
        return destination === undefined ? undefined : { destination };
      }
      const username = firstString(body, ["username", "email", "phoneNumber"]);
      return username === undefined ? undefined : { username };
    },
  };
}

/** `value` when it is a string. */
function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A parsed JSON body's fields: the body when it is an object, not an array. */
function readFields(parsed: unknown): object | undefined {
  return typeof parsed === "object" && parsed !== null && !isArray(parsed)
    ? parsed
    : undefined;
}
