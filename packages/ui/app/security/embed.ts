/**
 * `@bunnery/ui/security/embed` (bunnery/bunnery#1225): the security UI for
 * a host's own React 19 app, as source its bundler builds with the host's
 * React (`react`, `react-dom`, `@tanstack/react-query`, `@bunnery/client`
 * and `@bunnery/security` are optional peers of this entry). The prebuilt
 * `/security/mount` is the same core with React bundled in. No stylesheet
 * and nothing run at load; the host links `@bunnery/ui/security/mount.css`.
 * Its types are `lib/security/embed.ts`'s.
 */
export { SecurityConsole } from "./SecurityConsole";
export type { SecurityConsoleProps } from "../../lib/security/embed.ts";
export type {
  SecurityIdleText,
  SecurityUiConfig,
} from "../../lib/security/browser/config.ts";
export type { SecurityMountOptions } from "../../lib/security/mount.ts";
export type {
  HostColorScheme,
  MountLayoutOptions,
  MountOptions,
  MountTheme,
  UiShell,
} from "../../lib/kit/browser/mount.ts";
export type { UiUnauthorized } from "../../lib/kit/browser/unauthorized.ts";
