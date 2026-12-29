/**
 * The options every served UI's server function takes, in one type:
 * `jobsUi()`, `securityUi()` and `docsUi()` take these with the same types
 * and meaning, beside their own (the API, `authorize` with each UI's
 * context, `sections` with each UI's ids). `authUi()` takes the language
 * options and `encryption` from it.
 */
import type { LoggerLike, RouterHandler } from "@bunnery/common";
import type { UiLocaleOptions } from "./browser/i18n/types";
import type { UiBrand, UiLayoutOptions, UiThemeInput } from "./browser/shared";
import type { UiShell } from "./browser/mount";
import type { UnauthorizedOptions } from "./browser/unauthorized";

/**
 * The options every served UI takes. `MessageKey` is the UI's message keys,
 * for `messages`. Each UI's options extend it with these types unchanged.
 */
export interface UiServerOptions<
  MessageKey extends string = string,
> extends UiLocaleOptions<MessageKey> {
  /** Where the UI is mounted. Default: the UI's own (`"/jobs"`, `"/security"`, `"/docs"`). */
  basePath?: string;
  /** The page title. Default: the UI's own (`"Jobs"`, `"Security"`, `"API docs"`). */
  title?: string;
  /** Your app's `{ name, logo?, logoDark?, homeUrl? }`, drawn first in the UI's frame and after the page title. Default: none. */
  brand?: UiBrand;
  /** Origins the page may load images from besides its own, added to its CSP's `img-src`. Default: none. */
  imageSources?: readonly string[];
  /** A stylesheet of yours on this origin, linked after the UI's own. Default: none. */
  stylesheet?: string;
  /**
   * Encrypts the requests the served page sends, and opens their answers,
   * for a server behind `encryptedRoute()` of `@bunnery/encryption/http`:
   * `publicKeys` is the public key (`bxp1.…`) of the decryptor it opens
   * them with, and `audience` the name that decryptor checks, when it was
   * given one (`createDecryptor({ audience })`): the same string on both
   * sides, 1 to 256 characters. What is encrypted is every request to the
   * API (the jobs UI's live socket too, when the API's socket takes it, and
   * the security UI's step-up page), the docs viewer's try-it requests and
   * a document it fetches from a URL, and every call the sign-in pages make
   * to better-auth. Requests to the UI's own routes (its bundle, its
   * languages, a docs thunk's `document.json`) stay plain. The page loads
   * `@bunnery/encryption`'s `createEncryptor()` at its first request, as a
   * chunk of its own, and sends nothing until it has: a chunk that fails to
   * load fails the request. Needs `@bunnery/encryption` installed; a wrong
   * key or audience, or a missing package, is the UI's `ConfigError`.
   * Default: none, plain requests.
   */
  encryption?: { publicKeys: string; audience?: string };
  /** The header every change carries for the API's CSRF check, or `false` for none. Default: the UI's own. */
  csrfHeader?: string | false;
  /** Sends the browser to a sign-in page on an authorization failure. Default: off. */
  unauthorized?: UnauthorizedOptions;
  /** Handlers run on every one of the UI's routes, before `authorize`. Default: none. */
  middleware?: readonly RouterHandler[];
  /** A colour scheme, or `{ mode?, light?, dark? }` with colours by token. Default: `"system"`. */
  theme?: UiThemeInput;
  /** Where the content sits on a wide screen, and how tightly tables are set. Default: centred at 1400px, compact. */
  layout?: UiLayoutOptions;
  /** How much of its own frame the UI draws: `"full"`, `"tabs"` or `"none"`. Default: `"full"`. */
  shell?: UiShell;
  /**
   * Where the bundle comes from. Unset (default): the prebuilt `dist/` when
   * present, else an in-memory `Bun.build` on the first request. `true`:
   * always build in memory. `false`: `dist/` is required.
   */
  dev?: boolean;
  /** Receives the UI's warnings. Default: a console logger. */
  logger?: LoggerLike;
}
