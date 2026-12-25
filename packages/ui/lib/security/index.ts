/**
 * `@bunnery/ui/security`: `securityUi()`, the
 * management UI of `@bunnery/security` (an optional peer this entry
 * needs), on @bunnery/ui's kit.
 */
export {
  createSecurityUi,
  DEFAULT_BASE_PATH,
  DEFAULT_TITLE,
  securityUi,
} from "./securityUi";
export type { SecurityUiInternals } from "./securityUi";
export { securityStepUpUrl } from "./stepUpUrl";
export type {
  SecurityUi,
  SecurityUiApiOptions,
  SecurityUiAuthorize,
  SecurityUiAuthorizeContext,
  SecurityUiBaseOptions,
  SecurityUiOptions,
  SecurityUiStepUpOptions,
  SecurityUiUrlOptions,
} from "./types";
export type { UiAuthorize } from "../kit/serve";
export type { UiServerOptions } from "../kit/serverOptions";
export type { UiAuthorizeResult, UiBrand } from "../kit/browser/shared";
export type { SecurityIdleText, SecurityUiConfig } from "./browser/config";
export type { SecurityUiSectionId } from "./browser/sections";
export { SECURITY_UI_CONFIG_ELEMENT_ID } from "./browser/config";
export type {
  UiAlign,
  UiDensity,
  UiColorToken,
  UiLayout,
  UiLayoutOptions,
  UiLayoutScope,
  UiThemeColors,
  UiThemeInput,
  UiThemeOptions,
} from "../kit/browser/shared";
export type {
  UiUnauthorized,
  UiUnauthorizedStatus,
} from "../kit/browser/unauthorized";
export { securityUiMountTags } from "./securityUi";
export type {
  UiMountTag,
  UiMountTags,
  UiMountTagsOptions,
} from "../kit/mountTags";
