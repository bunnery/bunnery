/**
 * The CAPTCHA gate the pages' better-auth client sends through. It is in
 * the entry and small: it only passes requests on, and looks at a `403`.
 * Everything that draws a widget or reads a refusal is loaded when a
 * request first needs it (`./run`), and each provider's widget is a chunk
 * of its own, so a page with no CAPTCHA loads none.
 *
 * A token is asked for in two cases: a request to one of better-auth's
 * `captcha` plugin's endpoints (its widget, the token in
 * `x-captcha-response`), and a request a defence refused with a CAPTCHA
 * problem (`captcha_required`, `captcha_failed`), sent again once with the
 * token. The widget is drawn in the {@link CaptchaSlot} of the form that
 * sent the request, above its button.
 */
import type {
  CaptchaLoader,
  CaptchaProblem,
  CaptchaProblemProvider,
  CaptchaWidget,
} from "@bunnery/security/challenge/browser";
import type {
  AuthUiCaptcha,
  AuthUiConfig,
} from "../../../lib/auth/browser/config";

/** Where the widgets come from: the bundle's own chunks, or a host's `@bunnery/security`. */
export interface CaptchaWidgets {
  /** The loader that draws `descriptor`, or `undefined` when none does. */
  readonly loader: (
    descriptor: CaptchaProblemProvider,
  ) => Promise<CaptchaLoader | undefined>;
  /** Whether a refusal's body is a CAPTCHA problem. */
  readonly problem: () => Promise<(body: unknown) => body is CaptchaProblem>;
  /**
   * Starts loading what answering a refusal needs (the problem reader, the
   * proof of work), so it is at hand when a refusal comes. Never throws.
   */
  readonly warm?: () => void;
}

/** One form's place for a widget, above its button. */
export interface CaptchaSlotHandle {
  /** The element widgets are drawn in. */
  readonly element: HTMLElement;
  /** Shows or hides the prompt to complete the check. */
  readonly show: (shown: boolean) => void;
}

/** The gate: what the client sends through, and the forms' slots. */
export interface CaptchaGate {
  /** The client's fetch, through the gate. */
  readonly fetch: (request: Request) => Promise<Response>;
  /** better-auth's base URL as the pages call it (the description's `authBase`). */
  readonly authBase: string;
  /** The page's CAPTCHA, as `authUi()` resolved it, or `null`. */
  readonly captcha: AuthUiCaptcha | null;
  /** Where the widgets come from; `undefined` for a host that gave none. */
  readonly widgets: CaptchaWidgets | undefined;
  /** The forms' slots, in the order they appeared. */
  readonly slots: CaptchaSlotHandle[];
  /** The slot of the form sent last, while it is on the page. */
  active: CaptchaSlotHandle | null;
  /** The plugin's widget drawn in each slot, kept for the form's next request. */
  readonly drawn: Map<CaptchaSlotHandle, CaptchaWidget>;
  /**
   * Starts loading what answering a refusal needs, once: a defence that
   * asks for a CAPTCHA may refuse the page's own later requests too, its
   * chunks among them, so they are fetched before the first form is sent.
   */
  readonly warm: () => void;
}

/** What answering a refusal runs, loaded when first needed. */
export type RunModule = typeof import("./run");

/** The fetch the client sends with. */
type Send = (request: Request) => Promise<Response>;

/** The codes of a CAPTCHA refusal that a token answers. */
const ANSWERABLE = new Set(["captcha_required", "captcha_failed"]);

/** The `code` of a refusal's JSON body, or `undefined` when it has none. */
function readCode(body: unknown): string | undefined {
  return typeof body === "object" &&
    body !== null &&
    "code" in body &&
    typeof body.code === "string"
    ? body.code
    : undefined;
}

/**
 * Whether `response` may be a CAPTCHA refusal a token answers: a `403` with
 * a JSON body whose `code` says so. It reads a copy of the body, so any
 * other refusal (a `403` for an address not confirmed yet, say) goes back
 * to the form at once, without loading `./run`.
 */
async function mayBeRefusal(response: Response): Promise<boolean> {
  if (
    response.status !== 403 ||
    !(response.headers.get("content-type") ?? "").includes("json")
  ) {
    return false;
  }
  const code = await response
    .clone()
    .json()
    .then(readCode, () => undefined);
  return code !== undefined && ANSWERABLE.has(code);
}

/**
 * The gate for `config`'s CAPTCHA, sending with `send` (default the
 * global `fetch`). Without `widgets` it sends requests unchanged, and says
 * once on the console when better-auth's plugin needs a widget it cannot
 * draw. `load` loads `./run` (a test's seam). When it cannot be loaded, a
 * refusal goes back to the form as it came, so the form asks for the check
 * rather than saying the service could not be reached.
 */
export function createCaptchaGate(
  config: Pick<AuthUiConfig, "captcha" | "description">,
  widgets: CaptchaWidgets | undefined,
  send?: Send,
  load: () => Promise<RunModule> = () => import("./run"),
): CaptchaGate {
  const base: Send = send ?? ((request) => globalThis.fetch(request));
  const captcha = config.captcha ?? null;
  let run: Promise<RunModule> | undefined;
  /** `./run`, loaded once; a failed load is tried again on the next use. */
  const runModule = (): Promise<RunModule> => {
    run ??= load().catch((error: unknown) => {
      run = undefined;
      throw error;
    });
    return run;
  };
  let warmed = false;
  if (widgets === undefined && captcha?.widget != null) {
    console.warn(
      '@bunnery/ui/auth: better-auth asks for a CAPTCHA on some forms; pass captcha={() => import("@bunnery/security/challenge/browser")} so the pages can draw it',
    );
  }
  const gate: CaptchaGate = {
    authBase: config.description.authBase,
    captcha,
    widgets,
    slots: [],
    active: null,
    drawn: new Map(),
    warm: () => {
      if (warmed || widgets === undefined) return;
      warmed = true;
      runModule().catch(() => undefined);
      widgets.warm?.();
    },
    fetch: async (request) => {
      if (widgets === undefined) return base(request);
      if (captcha?.widget != null) {
        let module: RunModule;
        try {
          module = await runModule();
        } catch (error) {
          // Sent without a token: the refusal it gets reaches the form.
          console.warn("@bunnery/ui/auth: the CAPTCHA could not load", error);
          return base(request);
        }
        return module.sendWithCaptcha(gate, widgets, base, request);
      }
      const copy = request.clone();
      const response = await base(request);
      if (!(await mayBeRefusal(response))) return response;
      let module: RunModule;
      try {
        module = await runModule();
      } catch (error) {
        // The refusal itself goes to the form, which asks for the check,
        // rather than a failed load read as the service being unreachable.
        console.warn("@bunnery/ui/auth: the CAPTCHA could not load", error);
        return response;
      }
      return module.answerRefusal(gate, widgets, base, copy, response);
    },
  };
  return gate;
}

/** Takes `slot` off the gate, and its widget off the page. */
export function releaseSlot(gate: CaptchaGate, slot: CaptchaSlotHandle): void {
  const at = gate.slots.indexOf(slot);
  if (at !== -1) gate.slots.splice(at, 1);
  if (gate.active === slot) gate.active = null;
  gate.drawn.get(slot)?.remove();
  gate.drawn.delete(slot);
}
