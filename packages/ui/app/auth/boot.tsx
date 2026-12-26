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
import { servedEncryptor, servedFetch } from "../kit/servedEncryptor";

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

/** A `fetch(request)` of a test's, as the encryptor's `fetch(url, init)`; `undefined` for the global one. */
function plainSend(
  fetch: AuthApiOptions["fetch"],
): ((input: string, init: RequestInit) => Promise<Response>) | undefined {
  return fetch === undefined
    ? undefined
    : (input, init) => fetch(new Request(input, init));
}

/**
 * The client's `fetch(request)` over `send(url, init)`, the served
 * encryptor's: the request's method, headers, body, credentials and abort
 * signal handed over as they are.
 */
function encryptedSend(
  send: (input: string, init: RequestInit) => Promise<Response>,
): NonNullable<AuthApiOptions["fetch"]> {
  return async (request) =>
    send(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers.entries()),
      body:
        request.method === "GET" || request.method === "HEAD"
          ? undefined
          : new Uint8Array(await request.arrayBuffer()),
      credentials: request.credentials,
      signal: request.signal,
    });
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
  // With `encryption`, every call to better-auth is encrypted, the
  // CAPTCHA's retry with its token too: the gate sends through it.
  const encryptor = servedEncryptor(config.encryption);
  const send =
    encryptor === undefined
      ? options.client?.fetch
      : encryptedSend(servedFetch(encryptor, plainSend(options.client?.fetch)));
  const captcha = createCaptchaGate(config, BUILT_IN_WIDGETS, send);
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
        <App
          value={{
            config,
            api,
            captcha,
            ...(options.client?.fetch === undefined
              ? {}
              : { fetch: options.client.fetch }),
          }}
        />
      </I18nProvider>
    </StrictMode>,
  );
  return { config, root };
}
