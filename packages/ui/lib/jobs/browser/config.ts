/**
 * The contract between `jobsUi()` (server, `lib/jobs/`) and the React app (`app/jobs/`).
 *
 * The server resolves this once per mount and inlines it into the HTML shell as
 * `<script type="application/json" id="bun-jobs-ui-config" nonce="…">`. The app
 * reads it before its first request. It must stay free of runtime imports: both
 * sides import it, and the app side is bundled for the browser.
 */

import type { UiShell } from "../../kit/browser/mount";
import type { UiLayout, UiTheme } from "../../kit/browser/shared";
import type { ResolvedUiBrand } from "../../kit/browser/brand";
import type { UiI18nConfig } from "../../kit/browser/i18n/types";
import type { UiUnauthorized } from "./unauthorized";

export type { UiTheme };

/** Id of the `<script type="application/json">` element carrying {@link JobsUiConfig}. */
export const JOBS_UI_CONFIG_ELEMENT_ID = "bun-jobs-ui-config";

/** Sections of the app a mount can switch off. */
export interface JobsUiSections {
  /** Job/queue/runner management screens. Defaults to `true`. */
  manage: boolean;
  /** The OpenAPI and AsyncAPI documentation viewers. Defaults to `true`. */
  docs: boolean;
  /**
   * The Summoning section: its nav entry and its `/summon` screen, part of
   * `manage` (off with it). A queue's own Summon tab stays. Defaults to
   * `true`, as in a config from before the option, which has no such key.
   */
  summoning?: boolean;
  /** The Overview section, part of `manage`. Defaults to `true`. */
  overview?: boolean;
  /** The Queues section and its queue, job and worker pages reached from it, part of `manage`. Defaults to `true`. */
  queues?: boolean;
  /** The Workers section, part of `manage`. Defaults to `true`. */
  workers?: boolean;
  /** The Providers section, part of `manage`. Defaults to `true`. */
  providers?: boolean;
  /** The Runners section, part of `manage`. Defaults to `true`. */
  runners?: boolean;
  /** The Events section, part of `manage`. Defaults to `true`. */
  events?: boolean;
}

/** Resolved configuration handed to the browser. Never carries secrets. */
export interface JobsUiConfig {
  /** Shape version of this object, bumped on a breaking change. Currently `1`. */
  version: 1;
  /** Page title and brand text. Defaults to `"Jobs"`. */
  title: string;
  /**
   * The app's brand (the `brand` option, checked), or `null` for none.
   * Optional, so a config written before the option keeps working.
   */
  brand?: ResolvedUiBrand | null;
  /** Absolute path the UI is mounted at, no trailing slash (e.g. `"/jobs"`). Client routes live under it. */
  basePath: string;
  /** Path the hashed assets are served from, e.g. `"/jobs/assets"`. */
  assetsPath: string;
  /**
   * Base URL of the management API with no trailing slash: a same-origin
   * absolute path (`"/jobs-api"`) or, with `apiUrl`, a full origin-qualified URL.
   */
  apiBase: string;
  /**
   * Header every mutation must carry (any non-empty value), or `null` when the
   * API has no CSRF header configured. Mirrors the API's `csrf.header`.
   */
  csrfHeader: string | null;
  /**
   * The public key the served page encrypts its API requests with, and
   * the audience it names (the `encryption` option); `null` for plain requests. Absent in a mount's
   * and an embed's, which take the host's `encryptor` instead.
   */
  encryption?: { publicKeys: string; audience?: string } | null;
  /**
   * The API's WebSocket endpoint, when it has one: `path` is the full path
   * (including the API basePath); `port` is set only for a dedicated-port
   * socket. `null` when the API has no socket. `/meta` remains the authority at
   * runtime; this lets the app connect without waiting for it.
   */
  websocket: { path: string; port: number | null } | null;
  /** Full paths of the API's spec documents, or `null` when docs are off. */
  docs: { openapi: string; asyncapi: string | null } | null;
  /**
   * Which parts and sections are on (the `sections` option, checked): the
   * groups `manage` and `docs`, and one key per section of `JOBS_SECTIONS`.
   * A key a config from before the option lacks is on.
   */
  sections: JobsUiSections;
  /** Initial colour scheme. */
  theme: UiTheme;
  /** Where the content sits on a wide screen (the `layout` option, checked). */
  layout: UiLayout;
  /**
   * The language options (`locale`, `fallbackLocale`, `locales`,
   * `messages`), checked: the locale the page starts in, its direction, and
   * the host's messages. Optional, so a config written by hand before the
   * options keeps working: without it the UI is in English.
   */
  i18n?: UiI18nConfig;
  /** How much of its own frame the UI draws (the `shell` option, checked; `"full"` when unset). */
  shell: UiShell;
  /**
   * Where an authorization failure sends the browser (`jobsUi()`'s
   * `unauthorized`), or `null` when it is off: the app then shows each
   * screen's own message, as before.
   */
  unauthorized: UiUnauthorized | null;
}
