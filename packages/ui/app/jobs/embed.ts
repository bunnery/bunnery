/**
 * `@bunnery/ui/jobs/embed` (bunnery/bunnery#1225): the jobs UI for a host's
 * own React 19 app, as source its bundler builds with the host's React
 * (`react`, `react-dom`, `@tanstack/react-query`, `@bunnery/client` and
 * `@bunnery/jobs` are optional peers of this entry). The prebuilt
 * `/jobs/mount` is the same core with React bundled in. No stylesheet and
 * nothing run at load; the host links `@bunnery/ui/jobs/mount.css`. Its
 * types are `lib/jobs/embed.ts`'s.
 */
export { JobsConsole } from "./JobsConsole";
export type { JobsConsoleProps } from "../../lib/jobs/embed.ts";
export type {
  JobsUiConfig,
  JobsUiSections,
} from "../../lib/jobs/browser/config.ts";
export type { JobsMountOptions } from "../../lib/jobs/mount.ts";
export type {
  HostColorScheme,
  MountLayoutOptions,
  MountOptions,
  MountTheme,
  UiShell,
} from "../../lib/kit/browser/mount.ts";
export type { UiUnauthorized } from "../../lib/kit/browser/unauthorized.ts";
