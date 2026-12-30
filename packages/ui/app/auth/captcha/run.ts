/**
 * Asking for a CAPTCHA token, loaded the first time a request needs one:
 * matching a request to better-auth's plugin's endpoints, drawing the
 * widget in the sending form's slot, and answering a defence's refusal by
 * sending the request again once, with the token.
 */
import type {
  CaptchaProblem,
  CaptchaProblemProvider,
  CaptchaWidget,
} from "@bunnery/security/challenge/browser";
import type { CaptchaGate, CaptchaSlotHandle, CaptchaWidgets } from "./gate";
import { parseJson } from "@bunnery/contract";

/** The fetch the client sends with. */
type Send = (request: Request) => Promise<Response>;

/** better-auth's header for its plugin's token, and a refusal's default. */
const TOKEN_HEADER = "x-captcha-response";

/** The header naming the provider a refusal's token was solved with. */
const PROVIDER_HEADER = "x-captcha-provider";

/** better-auth's endpoint pattern as a regular expression: `*` one segment, `**` any. */
function patternOf(endpoint: string): RegExp {
  const source = endpoint
    .split(/(\*\*|\*)/)
    .map((part) =>
      part === "**"
        ? ".*"
        : part === "*"
          ? "[^/]*"
          : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${source}$`);
}

/** The better-auth path `url` asks for (without its base path). */
function authPath(url: string, authBase: string): string {
  const origin = globalThis.location?.origin ?? "http://localhost";
  const base = new URL(authBase, origin).pathname.replace(/\/+$/, "");
  const path = new URL(url, origin).pathname;
  const within = path.startsWith(`${base}/`) ? path.slice(base.length) : path;
  return within.length > 1 ? within.replace(/\/+$/, "") : within;
}

/** Whether `request` goes to one of the plugin's endpoints. */
export function needsToken(
  url: string,
  authBase: string,
  endpoints: readonly string[],
): boolean {
  const path = authPath(url, authBase);
  return endpoints.some((endpoint) =>
    endpoint.includes("*") ? patternOf(endpoint).test(path) : endpoint === path,
  );
}

/** The slot of the form that sent the request: the one sent last, else the newest. */
function slotOf(gate: CaptchaGate): CaptchaSlotHandle | undefined {
  if (gate.active !== null && gate.slots.includes(gate.active)) {
    return gate.active;
  }
  return gate.slots.at(-1);
}

/** The page's CSP nonce, for a provider's script. */
function nonce(): string | undefined {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[property="csp-nonce"]',
  );
  const value = meta?.nonce || meta?.getAttribute("nonce") || "";
  return value === "" ? undefined : value;
}

/** Whether the person has something to do: a widget they see, not the proof of work or reCAPTCHA v3. */
function shows(descriptor: CaptchaProblemProvider): boolean {
  const { data } = descriptor;
  if (descriptor.field === "g-recaptcha-response") {
    return !(
      typeof data === "object" &&
      data !== null &&
      "version" in data &&
      data.version === 3
    );
  }
  return (
    descriptor.field === "cf-turnstile-response" ||
    descriptor.field === "h-captcha-response"
  );
}

/** Waits for `promise`, or throws an `AbortError` once `signal` aborts. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const reason = (): Error =>
    signal.reason instanceof Error
      ? signal.reason
      : new DOMException("The request was aborted.", "AbortError");
  if (signal.aborted) return Promise.reject(reason());
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(reason());
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** The answer a page reads when no token could be had: a CAPTCHA failure. */
function failed(): Response {
  return new Response(
    JSON.stringify({ code: "captcha_failed", message: "no CAPTCHA token" }),
    { status: 403, headers: { "content-type": "application/json" } },
  );
}

/** `request` with `headers` added. */
function withHeaders(
  request: Request,
  headers: Readonly<Record<string, string>>,
): Request {
  const next = new Headers(request.headers);
  for (const [name, value] of Object.entries(headers)) next.set(name, value);
  return new Request(request, { headers: next });
}

/** A token from `widget`, showing the prompt in `slot` while the person has to act. */
async function tokenFrom(
  widget: CaptchaWidget,
  descriptor: CaptchaProblemProvider,
  slot: CaptchaSlotHandle | undefined,
  signal: AbortSignal,
): Promise<string> {
  const visible = slot !== undefined && shows(descriptor);
  if (visible) slot.show(true);
  try {
    return await untilAborted(widget.token(), signal);
  } finally {
    if (visible) slot.show(false);
  }
}

/** Draws `descriptor` in a holder of its own inside `slot` (none: no element). */
async function draw(
  widgets: CaptchaWidgets,
  descriptor: CaptchaProblemProvider,
  slot: CaptchaSlotHandle | undefined,
): Promise<CaptchaWidget | undefined> {
  const loader = await widgets.loader(descriptor);
  if (loader === undefined) return undefined;
  const visible = shows(descriptor);
  // A widget that draws in the page, with no slot to draw in: another may not.
  if (visible && slot === undefined) return undefined;
  // The proof of work and reCAPTCHA v3 draw nothing: their holder stays
  // detached, out of the page.
  const holder = (slot?.element.ownerDocument ?? document).createElement("div");
  if (visible && slot !== undefined) slot.element.append(holder);
  try {
    const widget = loader.render(holder, descriptor, { nonce: nonce() });
    return {
      token: widget.token,
      reset: widget.reset,
      remove: () => {
        widget.remove();
        holder.remove();
      },
    };
  } catch (error) {
    holder.remove();
    throw error;
  }
}

/**
 * Sends a request through better-auth's plugin: one to its endpoints
 * carries the widget's token, which is reset after it (a token is good
 * once); a defence's refusal is then answered as {@link answerRefusal}.
 */
export async function sendWithCaptcha(
  gate: CaptchaGate,
  widgets: CaptchaWidgets,
  send: Send,
  request: Request,
): Promise<Response> {
  const captcha = gate.captcha;
  const descriptor = captcha?.widget;
  const copy = request.clone();
  let response: Response;
  if (
    descriptor != null &&
    needsToken(request.url, gate.authBase, captcha!.endpoints)
  ) {
    const slot = slotOf(gate);
    let widget = slot === undefined ? undefined : gate.drawn.get(slot);
    try {
      if (widget === undefined) {
        widget = await draw(widgets, descriptor, slot);
        if (widget !== undefined && slot !== undefined) {
          gate.drawn.set(slot, widget);
        }
      }
      if (widget === undefined) return failed();
      const token = await tokenFrom(widget, descriptor, slot, request.signal);
      response = await send(withHeaders(request, { [TOKEN_HEADER]: token }));
    } catch (error) {
      if (request.signal.aborted) throw error;
      console.warn("@bunnery/ui/auth: the CAPTCHA could not be solved", error);
      return failed();
    } finally {
      widget?.reset();
      if (slot === undefined) widget?.remove();
    }
  } else {
    response = await send(request);
  }
  if (
    response.status !== 403 ||
    !(response.headers.get("content-type") ?? "").includes("json")
  ) {
    return response;
  }
  return answerRefusal(gate, widgets, send, copy, response);
}

/**
 * Answers a defence's CAPTCHA refusal: draws the first of its CAPTCHAs
 * this page can in the sending form's slot, waits for the token, and sends
 * `copy` (the request as it was first sent) again once, with it. Any other
 * `403` is returned as it came.
 */
export async function answerRefusal(
  gate: CaptchaGate,
  widgets: CaptchaWidgets,
  send: Send,
  copy: Request,
  response: Response,
): Promise<Response> {
  const body = await response
    .clone()
    .text()
    .then(parseJson)
    .catch(() => undefined);
  let isProblem: (body: unknown) => body is CaptchaProblem;
  try {
    isProblem = await widgets.problem();
  } catch (error) {
    // The refusal goes to the form, which asks for the check.
    console.warn("@bunnery/ui/auth: the CAPTCHA could not load", error);
    return response;
  }
  if (!isProblem(body) || body.code === "captcha_unavailable") return response;
  const slot = slotOf(gate);
  for (const descriptor of body.captcha.providers) {
    if (descriptor.data === null || descriptor.data === undefined) continue;
    let widget: CaptchaWidget | undefined;
    try {
      widget = await draw(widgets, descriptor, slot);
      if (widget === undefined) continue;
      const token = await tokenFrom(widget, descriptor, slot, copy.signal);
      return await send(
        withHeaders(copy, {
          [body.captcha.header ?? TOKEN_HEADER]: token,
          [PROVIDER_HEADER]: descriptor.provider,
        }),
      );
    } catch (error) {
      if (copy.signal.aborted) throw error;
      console.warn("@bunnery/ui/auth: the CAPTCHA could not be solved", error);
      return response;
    } finally {
      widget?.remove();
    }
  }
  return response;
}
