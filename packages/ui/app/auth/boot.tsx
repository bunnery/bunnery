/**
 * Starts the served sign-in pages: reads the inlined configuration, applies
 * the scheme and layout, and renders into `#root`. A missing or malformed
 * configuration renders a plain message (nothing can be asked of the
 * sign-in service without it) and rethrows.
 */
import type { Root } from "react-dom/client";
import type { AuthUiConfig } from "../../lib/auth/browser/config";
import type { AuthApiOptions } from "./api/client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "../kit/i18n/provider";
import { LOCALE_LOADERS } from "./locales.gen";
import { applyLayout } from "../kit/layout";
import { createAuthApi } from "./api/client";
import { BUILT_IN_WIDGETS } from "./captcha/builtIn";
import { createCaptchaGate } from "./captcha/gate";
import { App } from "./App";
import { readAuthUiConfig } from "./config";
import { applyTheme, initialTheme, LOCALE_STORAGE_KEY } from "./theme";

/** Options of {@link boot}. */
export interface BootOptions {
  /** The document to read the configuration from and render into. Defaults to `document`. */
  doc?: Document;
  /** Passed to the better-auth client (tests inject `fetch`). */
  client?: AuthApiOptions;
}

/** What {@link boot} started. */
export interface BootResult {
  /** The configuration it read. */
  config: AuthUiConfig;
  /** The React root; `unmount()` tears the pages down. */
  root: Root;
}

/** See the module comment. */
export function boot(options: BootOptions = {}): BootResult {
  const doc = options.doc ?? document;
  const container = doc.getElementById("root");
  if (!container) {
    throw new Error("The page has no #root element.");
  }
  let config: AuthUiConfig;
  try {
    config = readAuthUiConfig(doc);
  } catch (error) {
    container.textContent = `The sign-in pages could not start: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  }
  applyTheme(initialTheme(config.theme), doc.documentElement);
  applyLayout(config.layout, doc.documentElement);
  const captcha = createCaptchaGate(
    config,
    BUILT_IN_WIDGETS,
    options.client?.fetch,
  );
  const api = createAuthApi(config, {
    ...options.client,
    fetch: captcha.fetch,
  });
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <I18nProvider
        config={config.i18n}
        builtIn={LOCALE_LOADERS}
        storageKey={LOCALE_STORAGE_KEY}
      >
        <App value={{ config, api, captcha }} />
      </I18nProvider>
    </StrictMode>,
  );
  return { config, root };
}
