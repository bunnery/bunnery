/**
 * `@bunnery/ui/docs/mount`'s types: what a
 * host page mounting the docs viewer in its own layout imports. The
 * function is the prebuilt browser module `dist/docs/mount/index.js`
 * (React bundled in), which `exports["./docs/mount"]` points at; this file
 * only declares it. `./docs/embed` stays the source-level alternative for a
 * host rendering the screens in its own React tree.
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
import type { DocsUiConfig } from "./browser/config";
import type { DocsSection } from "./browser/sections";

/**
 * What {@link mountDocsUi} takes: the document, where the viewer lives, and
 * the kit's {@link MountOptions}. A host serving the viewer with `docsUi()`
 * may pass its `ui.config` as it is.
 */
export interface DocsMountOptions
  extends MountOptions, Partial<Pick<DocsUiConfig, "version" | "assetsPath">> {
  /**
   * Called with each section's name as the docs viewer shows it, by its id
   * (`{ http: "API HTTP", … }`), for a host's own side menu:
   * once the UI has first rendered, and again whenever one changes (a new
   * locale, or a message for one arriving later from a source or a machine
   * translator). The mounted UI's `sectionLabels()` answers the same at any
   * time; `docsSectionLabels()` of `/docs/browser` gives them from a host's own messages
   * without mounting. Default: none.
   */
  onSectionLabels?: (
    labels: Readonly<Record<DocsSection["id"], string>>,
  ) => void;
  /** The OpenAPI 3.1 or AsyncAPI 3.0 document's URL: same-origin, or one its server lets this page fetch. */
  documentUrl: string;
  /** Where the host routes the viewer's paths (`"/admin/api-docs"`). */
  basePath: string;
  /**
   * A header the try-it panel adds on every mutation, or `false` (or
   * `null`) for none. Default: none. A value that is not a header name
   * throws a `TypeError`.
   */
  csrfHeader?: string | false | null;
  /** The specification-extension prefixes the viewer reads. Default: `["x-bun-common", "x-bun-jobs"]`. */
  extensions?: readonly string[];
  /** The viewer's title. Default: `"API docs"`. */
  title?: string;
  /**
   * Where an authorization failure on the document sends the browser when `onUnauthorized`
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
 * Mounts the docs viewer inside `element`, in a `<div data-bun-ui="docs">`
 * it creates there, and returns the handle the host drives it with. Link
 * `@bunnery/ui/docs/mount.css` (or the router's `/mount.css`) too.
 *
 * @throws A `TypeError` for an element that is not one, a missing `documentUrl` or `basePath`, or a bad `csrfHeader` or `unauthorized`.
 */
export declare function mountDocsUi(
  element: MountElement,
  options: DocsMountOptions,
): MountedUi<DocsSection["id"]>;

export type {
  MountedUi,
  MountElement,
  MountOptions,
} from "../kit/browser/mount";
