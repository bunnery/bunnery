/**
 * `@bunnery/ui`: every bunnery browser UI, one subpath each.
 *
 * - `@bunnery/ui/jobs`: `jobsUi()`, the @bunnery/jobs management UI
 *   (needs the optional peer `@bunnery/jobs`);
 *   `@bunnery/ui/jobs/browser`: its browser-safe config contract.
 * - `@bunnery/ui/docs`: `docsUi()`, the viewer for one OpenAPI or
 *   AsyncAPI document; `/docs/browser` its browser-safe contract;
 *   `/docs/hosted` what @bunnery/common's `"self-hosted"` viewer loads;
 *   `/docs/embed*` the viewer's screens, as source, for a host app to bundle.
 *
 * This root entry holds only what every UI shares and a browser may import:
 * the theme and layout types, the language options' types, the
 * `unauthorized` option's types and defaults, and the assets' `Cache-Control`. It never imports a UI or a domain package, so
 * importing it needs no peer.
 */
export {
  ASSET_CACHE_CONTROL,
  DEFAULT_UI_LAYOUT,
  isUiLayout,
  MIN_UI_MAX_WIDTH,
} from "./kit/browser/shared";
export type {
  UiAlign,
  UiAuthorizeResult,
  UiBrand,
  UiDensity,
  UiColorToken,
  UiLayout,
  UiLayoutOptions,
  UiLayoutScope,
  UiTheme,
  UiThemeColors,
  UiThemeInput,
  UiThemeOptions,
} from "./kit/browser/shared";
export type { UiLocaleOptions, UiMessages } from "./kit/browser/i18n/types";
export {
  DEFAULT_RETURN_PARAM,
  DEFAULT_UNAUTHORIZED_STATUSES,
} from "./kit/browser/unauthorized";
export type {
  UiUnauthorized,
  UiUnauthorizedStatus,
  UnauthorizedOptions,
} from "./kit/browser/unauthorized";
