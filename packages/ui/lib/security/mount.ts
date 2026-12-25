/**
 * `@bunnery/ui/security/mount`'s types: what
 * a host page mounting the security UI in its own layout imports. The
 * function is the prebuilt browser module `dist/security/mount/index.js`
 * (React bundled in), which `exports["./security/mount"]` points at; this
 * file only declares it, so the published types name no React or app type.
 */
import type {
  MountedUi,
  MountElement,
  MountOptions,
} from "../kit/browser/mount";
import type {
  UiUnauthorized,
  UnauthorizedOptions,
} from "../kit/browser/unauthorized";
import type { SecurityIdleText, SecurityUiConfig } from "./browser/config";
import type { SecurityUiSectionId } from "./browser/sections";

/**
 * What {@link mountSecurityUi} takes: where the API and the UI live, and the
 * kit's {@link MountOptions}. A host serving the UI with `securityUi()` may
 * pass its `ui.config` as it is: the fields only a page needs are accepted
 * and ignored.
 */
export interface SecurityMountOptions
  extends
    MountOptions,
    Partial<
      Pick<SecurityUiConfig, "version" | "assetsPath" | "docs" | "live">
    > {
  /**
   * Called with each section's name as the security UI shows it, by its id
   * (`{ bans: "Bannissements", … }`), for a host's own side menu:
   * once the UI has first rendered, and again whenever one changes (a new
   * locale, or a message for one arriving later from a source or a machine
   * translator). The mounted UI's `sectionLabels()` answers the same at any
   * time; `securitySectionLabels()` of `/security/browser` gives them from a host's own messages
   * without mounting. Default: none.
   */
  onSectionLabels?: (
    labels: Readonly<Record<SecurityUiSectionId, string>>,
  ) => void;
  /** The control plane API's base URL (`createSecurityApi`'s `basePath`, or an origin-qualified URL). */
  apiBase: string;
  /**
   * Sections to show, by id, as `securityUi()`'s `sections`: `false` leaves
   * one out of the nav and its pages say it is not available here.
   * Presentation, not access control. A bad value throws a `TypeError`.
   * Default: all on.
   */
  sections?: Partial<Record<SecurityUiSectionId, boolean>>;
  /** Where the host routes the UI's paths (`"/admin/security"`). */
  basePath: string;
  /**
   * The header every mutation carries. Default: @bunnery/security's,
   * `"x-bun-security-csrf"`. The type is every UI's (`string | false`), but
   * the security API checks one on every change, so `false` throws a
   * `TypeError`, as a value that is not a header name does.
   */
  csrfHeader?: string | false;
  /** Whether the API's break-glass account is configured, so its sign-in is offered. Default: `false`. */
  breakGlass?: boolean;
  /** The brand text the `"full"` shell shows. Default: `"Security"`. */
  title?: string;
  /**
   * The idle timeout's wording, as `securityUi()`'s `idleText` (the same
   * keys, placeholders and checks; a bad value throws a `TypeError`).
   * Default: every default wording.
   */
  idleText?: SecurityIdleText;
  /**
   * Where an authorization failure sends the browser when `onUnauthorized`
   * is not given; its `statuses` are the ones `onUnauthorized` is called
   * for. The server function's option: `{ redirectTo, returnParam?,
   * statuses? }`, checked by the same rules with the same defaults
   * (`returnParam` `"returnTo"`, `statuses` `[401]`; a bad value throws a
   * `TypeError`), so `ui.config.unauthorized` works as it is too. `null` is
   * none. Default: none.
   */
  unauthorized?: UnauthorizedOptions | UiUnauthorized | null;
}

/**
 * Mounts the security UI inside `element`, in a `<div data-bun-ui="security">`
 * it creates there, and returns the handle the host drives it with. Link
 * `@bunnery/ui/security/mount.css` (or the router's `/mount.css`) too.
 *
 * @throws A `TypeError` for an element that is not one, a missing `apiBase` or `basePath`, or a bad `idleText`, `csrfHeader` or `unauthorized`.
 */
export declare function mountSecurityUi(
  element: MountElement,
  options: SecurityMountOptions,
): MountedUi<SecurityUiSectionId>;

export type {
  MountedUi,
  MountElement,
  MountOptions,
} from "../kit/browser/mount";
