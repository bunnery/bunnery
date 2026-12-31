/**
 * What every CAPTCHA widget shares: the widget's interface, the loader a
 * provider's module exports, the script loader, and the token slot a
 * hosted widget fills. Nothing runs at import: a script tag, a global
 * callback or a widget appears only when a function is called.
 */
import type { CaptchaProblemProvider } from "./captchaProblem";
import type { JsonPrimitive } from "@bunnery/contract";
import { created, domElement, pageDocument, setGlobal } from "./dom";
import type { DomScript, PageElement } from "./dom";
import { memberOf } from "./read";

/** A CAPTCHA drawn in the page, by {@link renderCaptcha} or a loader's `render`. */
export interface CaptchaWidget {
  /**
   * The token, once the person (or, for the proof of work, the browser)
   * has solved it: waits until then, and resolves at once when it is solved
   * already. After a {@link reset} or an expiry it waits for a new one. It
   * rejects when the widget fails, or once it is removed.
   */
  readonly token: () => Promise<string>;
  /** Asks for a new token: after one was used, or refused. */
  readonly reset: () => void;
  /** Takes the widget off the page and stops its work. */
  readonly remove: () => void;
}

/** Options for {@link loadCaptchaScript}. */
export interface LoadCaptchaScriptOptions {
  /** The page's CSP nonce, set on the script element. Default: none. */
  readonly nonce?: string;
  /** reCAPTCHA's host: `www.google.com` (the default) or `www.recaptcha.net`. Ignored by the others. */
  readonly host?: string;
}

/** Options for {@link renderCaptcha} and a loader's `render`. */
export interface RenderCaptchaOptions {
  /** The page's CSP nonce, set on the provider's script. Default: none. */
  readonly nonce?: string;
}

/**
 * One provider's widget, each in a module of its own so a page bundles only
 * the ones it names: `turnstileLoader`, `hcaptchaLoader`,
 * `recaptchaLoader`, `powLoader`.
 */
export interface CaptchaLoader {
  /** The provider it draws, as its server-side factory is named: `turnstile`, `hcaptcha`, `recaptcha`, `pow`. */
  readonly id: string;
  /** Whether it draws `descriptor` (from its field, and its data). */
  readonly accepts: (descriptor: CaptchaProblemProvider) => boolean;
  /**
   * The provider's script, for {@link loadCaptchaScript}, which adds an
   * `onload` parameter naming the function the script calls when it is
   * ready; `undefined` for a widget with no script.
   */
  readonly script: ((options: LoadCaptchaScriptOptions) => string) | undefined;
  /** Whether the provider's script is loaded already (its global is there). */
  readonly ready: () => boolean;
  /**
   * Draws `descriptor` in `element`, loading the script first if needed.
   * `null` for a widget that draws nothing (reCAPTCHA v3, the proof of
   * work); one that needs an element throws a `TypeError` for it.
   */
  readonly render: (
    element: PageElement | null,
    descriptor: CaptchaProblemProvider,
    options?: RenderCaptchaOptions,
  ) => CaptchaWidget;
}

/** A script asked for: its load, and whether it has loaded. */
interface Asked {
  /** Resolves once it calls back. */
  readonly loading: Promise<void>;
  /** Whether it has called back. */
  done: boolean;
}

/** The scripts asked for, by URL: each is inserted once. Made on first use. */
let scripts: Map<string, Asked> | undefined;

/** Numbers the `onload` callbacks. */
let callbacks = 0;

/**
 * Inserts the script at `url` once, with `nonce`, and resolves when it
 * calls back through its `onload` parameter. Resolves at once when
 * `ready()` holds (the page loaded the script itself); a script that
 * loaded but whose global is gone since is inserted again.
 */
export function loadScript(
  url: string,
  nonce: string | undefined,
  ready: () => boolean,
): Promise<void> {
  scripts ??= new Map();
  const known = scripts.get(url);
  if (known !== undefined && (!known.done || ready())) return known.loading;
  if (known === undefined && ready()) return Promise.resolve();
  const page = pageDocument("loadCaptchaScript()");
  const asked: Asked = {
    done: false,
    loading: new Promise<void>((resolve, reject) => {
      const name = `bunSecurityCaptchaLoaded${++callbacks}`;
      const script = created<DomScript>(page, "script");
      setGlobal(name, () => {
        setGlobal(name, undefined);
        asked.done = true;
        resolve();
      });
      script.onerror = () => {
        setGlobal(name, undefined);
        scripts?.delete(url);
        script.remove();
        reject(new Error(`the CAPTCHA script ${url} did not load`));
      };
      script.async = true;
      if (nonce !== undefined && nonce !== "") script.nonce = nonce;
      script.src = `${url}${url.includes("?") ? "&" : "?"}onload=${name}`;
      (page.head ?? page.documentElement).appendChild(script);
    }),
  };
  scripts.set(url, asked);
  return asked.loading;
}

/**
 * Inserts a CAPTCHA provider's script once, with the page's CSP nonce, and
 * resolves when it is ready to draw widgets. A second call for the same
 * script waits for the first; a script already on the page is not added
 * again. Rejects when the script does not load (blocked, offline), and
 * throws a `TypeError` where there is no document.
 *
 * @param provider The provider's loader: `turnstileLoader`, `hcaptchaLoader`, `recaptchaLoader`.
 */
export function loadCaptchaScript(
  provider: CaptchaLoader,
  options: LoadCaptchaScriptOptions = {},
): Promise<void> {
  if (provider.script === undefined) return Promise.resolve();
  return loadScript(provider.script(options), options.nonce, provider.ready);
}

/** A token's slot: waited on until it is filled, cleared on reset or expiry. */
export interface TokenSlot {
  /** The token, or a wait for it. */
  readonly get: () => Promise<string>;
  /** Whether a token is in it now. */
  readonly filled: () => boolean;
  /** Fills it. */
  readonly set: (token: string) => void;
  /** Empties it: the next `get` waits for a new token. */
  readonly clear: () => void;
  /** Fails the wait, and every `get` until the next `clear`. */
  readonly fail: (error: Error) => void;
}

/** A new, empty {@link TokenSlot}. */
export function tokenSlot(): TokenSlot {
  let value: string | undefined;
  let settled = false;
  let resolve: (token: string) => void = () => {};
  let reject: (error: Error) => void = () => {};
  let waiting: Promise<string> = Promise.resolve("");
  const fresh = (): void => {
    settled = false;
    waiting = new Promise<string>((ok, no) => {
      resolve = ok;
      reject = no;
    });
    // A wait nobody made is not an unhandled rejection.
    waiting.catch(() => {});
  };
  fresh();
  return {
    get: () => (value === undefined ? waiting : Promise.resolve(value)),
    filled: () => value !== undefined,
    set: (token) => {
      value = token;
      if (settled) fresh();
      settled = true;
      resolve(token);
    },
    clear: () => {
      value = undefined;
      if (settled) fresh();
    },
    fail: (error) => {
      value = undefined;
      if (settled) fresh();
      settled = true;
      reject(error);
    },
  };
}

/** The site key a hosted CAPTCHA's descriptor carries; a `TypeError` without one. */
export function siteKeyOf(
  descriptor: CaptchaProblemProvider,
  name: string,
): string {
  const siteKey = memberOf(descriptor.data, "siteKey");
  if (typeof siteKey !== "string" || siteKey === "") {
    throw new TypeError(`${name}: the descriptor has no site key in its data`);
  }
  return siteKey;
}

/** A widget's id, as a hosted CAPTCHA's `render` answers it. */
export type HostedWidgetId = string | number;

/** A callback a hosted widget calls: with a token, or an error's code; Turnstile reads a truthy answer of its error callback as handled. */
export type HostedCallback = (value?: string | number) => true | undefined;

/** A hosted widget's parameters: its options and its callbacks. */
export type HostedParams = Readonly<
  Record<string, JsonPrimitive | HostedCallback>
>;

/** The widget API a hosted CAPTCHA's script defines (`turnstile`, `hcaptcha`, `grecaptcha`). */
export interface HostedApi {
  /** Draws a widget; its id. */
  render: (element: PageElement, params: HostedParams) => HostedWidgetId;
  /** Resets a widget. */
  reset: (id?: HostedWidgetId) => void;
  /** Removes a widget, where the API has it. */
  remove?: (id?: HostedWidgetId) => void;
  /** Runs an invisible widget (reCAPTCHA v3's answers its token). */
  execute?: (id?: HostedWidgetId) => void | PromiseLike<string>;
}

/** How {@link hostedWidget} draws one provider's widget. */
export interface HostedKind {
  /** The provider's name in messages: `Turnstile`. */
  readonly name: string;
  /** Its loader, for the script. */
  readonly loader: CaptchaLoader;
  /** Its API, once its script has run. */
  readonly api: () => HostedApi | undefined;
  /** The widget's parameters, beside the callbacks. */
  readonly params: Readonly<Record<string, JsonPrimitive>>;
  /** Whether it is invisible: `token()` runs it with `execute`. */
  readonly invisible: boolean;
}

/**
 * A hosted CAPTCHA's widget: loads the script, draws the widget in
 * `element` with callbacks that fill a {@link TokenSlot}, and resets or
 * removes it through the provider's API.
 */
export function hostedWidget(
  kind: HostedKind,
  element: PageElement | null,
  options: RenderCaptchaOptions & LoadCaptchaScriptOptions,
): CaptchaWidget {
  if (typeof element !== "object" || element === null) {
    throw new TypeError(
      `renderCaptcha(): ${kind.name} needs an element to draw in`,
    );
  }
  const slot = tokenSlot();
  let id: HostedWidgetId | undefined;
  let drawn = false;
  let removed = false;
  let running = false;
  const ready = loadCaptchaScript(kind.loader, options).then(() => {
    if (removed) return;
    const api = kind.api();
    if (api === undefined) {
      throw new Error(`${kind.name}'s script loaded without its API`);
    }
    id = api.render(element, {
      ...kind.params,
      callback: (token) => {
        running = false;
        if (typeof token === "string" && token !== "") slot.set(token);
        return undefined;
      },
      "expired-callback": () => {
        running = false;
        slot.clear();
        return undefined;
      },
      "error-callback": (code) => {
        running = false;
        slot.fail(
          new Error(
            `${kind.name} failed${code === undefined ? "" : ` (${String(code)})`}`,
          ),
        );
        // Turnstile: a truthy answer marks the error as handled.
        return true;
      },
    });
    drawn = true;
  });
  ready.catch((error: unknown) => {
    slot.fail(error instanceof Error ? error : new Error(String(error)));
  });
  return {
    token: async () => {
      await ready;
      if (removed) throw new Error(`the ${kind.name} widget was removed`);
      if (kind.invisible && !slot.filled() && !running) {
        running = true;
        kind.api()?.execute?.(id);
      }
      return slot.get();
    },
    reset: () => {
      if (removed) return;
      running = false;
      slot.clear();
      if (drawn) kind.api()?.reset(id);
    },
    remove: () => {
      if (removed) return;
      removed = true;
      slot.fail(new Error(`the ${kind.name} widget was removed`));
      const api = kind.api();
      if (drawn && api !== undefined) {
        if (api.remove === undefined) api.reset(id);
        else api.remove(id);
      }
      domElement(element).replaceChildren?.();
    },
  };
}
