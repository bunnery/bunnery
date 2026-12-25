/**
 * `@bunnery/ui/auth/mount`'s types: what a host page mounting the sign-in
 * pages in its own layout imports. The function is the prebuilt browser
 * module `dist/auth/mount/index.js` (React bundled in), which
 * `exports["./auth/mount"]` points at; this file only declares it, so the
 * published types name no React or app type.
 */
import type {
  MountedUi,
  MountElement,
  MountOptions,
} from "../kit/browser/mount";
import type { AuthUiConfig } from "./browser/config";

/** What the host's {@link AuthMountOptions.onSignedIn} and `onSignedOut` are told. */
export interface AuthLeaveDetail {
  /**
   * Where the person goes next: once signed in, the checked `returnTo` or
   * `afterSignIn`; once signed out, `afterSignOut`.
   */
  readonly target: string;
}

/**
 * What {@link mountAuthUi} takes: the pages' configuration (given, or read
 * from `authUi()`'s `config.json`), and the kit's {@link MountOptions}.
 */
export interface AuthMountOptions extends MountOptions {
  /**
   * The configuration `authUi()` serves at `<basePath>/config.json`, as it
   * is. Give this or {@link configUrl}, not both.
   */
  config?: AuthUiConfig;
  /**
   * Where to read that configuration (`"/auth/config.json"`), once, when
   * the pages mount; they show a loading card until it arrives and a retry
   * if it does not. Give this or {@link config}, not both.
   */
  configUrl?: string;
  /**
   * Where the host routes the pages' paths (`"/account"`). Default: the
   * configuration's `basePath`, or with `configUrl` the folder it is read
   * from (`"/auth"` for `"/auth/config.json"`).
   */
  basePath?: string;
  /** better-auth's base URL, in place of the configuration's (another origin, a proxy). Default: the configuration's. */
  authBase?: string;
  /**
   * Called once a person is signed in, in place of the page load to
   * `target` (the host's router moves instead). Default: a page load.
   */
  onSignedIn?: (detail: AuthLeaveDetail) => void;
  /** Called once a person is signed out, in place of the page load to `target`. Default: a page load. */
  onSignedOut?: (detail: AuthLeaveDetail) => void;
}

/**
 * Mounts the sign-in pages inside `element`, in a `<div data-bun-ui="auth">`
 * it creates there, and returns the handle the host drives them with. Link
 * `@bunnery/ui/auth/mount.css` too.
 *
 * @throws A `TypeError` for an element that is not one, neither or both of `config` and `configUrl`, a `config` that is not `authUi()`'s, or a callback that is not a function.
 */
export declare function mountAuthUi(
  element: MountElement,
  options: AuthMountOptions,
): MountedUi;

export type {
  MountedUi,
  MountElement,
  MountOptions,
} from "../kit/browser/mount";
export type { AuthUiConfig } from "./browser/config";
