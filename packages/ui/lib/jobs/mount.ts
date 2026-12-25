/**
 * `@bunnery/ui/jobs/mount`'s types: what a
 * host page mounting the jobs UI in its own layout imports. The function
 * itself is the prebuilt browser module `dist/jobs/mount/index.js` (React
 * bundled in), which `exports["./jobs/mount"]` points at; this file only
 * declares it, so the published types name no React or app type. The app's
 * own `app/jobs/mount.tsx` is held to this declaration by a type test.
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
import type { JobsUiConfig, JobsUiSections } from "./browser/config";
import type { JobsSectionId } from "./browser/sections";

/**
 * What {@link mountJobsUi} takes: where the API and the UI live, and the
 * kit's {@link MountOptions}. A host serving the UI with `jobsUi()` may pass
 * its `ui.config` as it is (`{ ...ui.config, shell: "tabs" }`): the fields
 * only a page needs are accepted and ignored.
 */
export interface JobsMountOptions
  extends
    MountOptions,
    Partial<
      Pick<JobsUiConfig, "version" | "assetsPath" | "websocket" | "docs">
    > {
  /**
   * Called with each section's name as the jobs UI shows it, by its id
   * (`{ queues: "Files d'attente", … }`), for a host's own side menu:
   * once the UI has first rendered, and again whenever one changes (a new
   * locale, or a message for one arriving later from a source or a machine
   * translator). The mounted UI's `sectionLabels()` answers the same at any
   * time; `jobsSectionLabels()` of `/jobs/browser` gives them from a host's own messages
   * without mounting. Default: none.
   */
  onSectionLabels?: (labels: Readonly<Record<JobsSectionId, string>>) => void;
  /** The management API's base URL, no trailing slash needed: a same-origin path (`"/admin/jobs-api"`) or an origin-qualified URL. */
  apiBase: string;
  /** Where the host routes the UI's paths (`"/admin/jobs"`): its links and history live under it. */
  basePath: string;
  /**
   * The header every mutation carries (the API's `csrf.header`), or `false`
   * (or `null`) for none. Default: none. A value that is not a header name
   * throws a `TypeError`.
   */
  csrfHeader?: string | false | null;
  /**
   * Switch a part or a section of the UI off (`{ summoning: false }`,
   * `{ manage: false }`), as `jobsUi()`'s `sections`: presentation, not
   * access control. Default: all on.
   */
  sections?: Partial<JobsUiSections>;
  /** The brand text the `"full"` shell shows. Default: `"Jobs"`. The page's title is the host's. */
  title?: string;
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
 * Mounts the jobs UI inside `element`, in a `<div data-bun-ui="jobs">` it
 * creates there, and returns the handle the host drives it with. Link
 * `@bunnery/ui/jobs/mount.css` (or the router's `/mount.css`) on
 * the page too.
 *
 * @throws A `TypeError` for an element that is not one, a missing `apiBase` or `basePath`, or a bad `csrfHeader` or `unauthorized`.
 */
export declare function mountJobsUi(
  element: MountElement,
  options: JobsMountOptions,
): MountedUi<JobsSectionId>;

export type {
  MountedUi,
  MountElement,
  MountOptions,
} from "../kit/browser/mount";
