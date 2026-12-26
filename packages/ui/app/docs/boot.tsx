import type { Root } from "react-dom/client";
import type { DocsUiConfig } from "../../lib/docs/browser/config.ts";
import { StrictMode } from "react";
import { I18nProvider } from "../kit/i18n/provider";
import { LOCALE_LOADERS } from "./locales.gen";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { readDocsUiConfig } from "./config";
import { createQueryClient } from "./queryClient";
import { applyLayout } from "../kit/layout";
import { applyTheme, initialTheme, LOCALE_STORAGE_KEY } from "./theme";
import { brandedTitle } from "../../lib/kit/browser/brand.ts";
import { docsServedFetch } from "./servedFetch";

/** Options of {@link boot}. */
export interface BootOptions {
  /** The document to read the config from and render into. Defaults to `document`. */
  doc?: Document;
  /** Retry failed reads. Defaults to `true`; tests pass `false`. */
  retry?: boolean;
}

/** What {@link boot} started. */
export interface BootResult {
  /** The config it read. */
  config: DocsUiConfig;
  /** The React root; `unmount()` tears the app down. */
  root: Root;
}

/**
 * Starts the viewer: reads the injected config, applies the theme and layout, and renders
 * into `#root`. A missing or malformed config renders a plain message
 * instead (there is no document to fetch without it) and rethrows.
 */
export function boot(options: BootOptions = {}): BootResult {
  const doc = options.doc ?? document;
  const container = doc.getElementById("root");
  if (!container) {
    throw new Error("The page has no #root element.");
  }
  let config: DocsUiConfig;
  try {
    config = readDocsUiConfig(doc);
  } catch (error) {
    container.textContent = `The API docs viewer could not start: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  }
  applyTheme(initialTheme(config.theme), doc.documentElement);
  applyLayout(config.layout, doc.documentElement);
  doc.title = brandedTitle(config.title, config.brand);

  const queryClient = createQueryClient({ retry: options.retry });
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <I18nProvider
        config={config.i18n}
        builtIn={LOCALE_LOADERS}
        storageKey={LOCALE_STORAGE_KEY}
      >
        <App
          config={config}
          queryClient={queryClient}
          fetch={docsServedFetch(config)}
        />
      </I18nProvider>
    </StrictMode>,
  );
  return { config, root };
}
