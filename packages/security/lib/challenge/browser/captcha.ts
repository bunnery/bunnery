/**
 * The CAPTCHA functions that take any descriptor: they pick the widget
 * from the built-in loaders, so they bundle every one of them (a few
 * kilobytes). A page that uses one provider calls its loader instead
 * (`turnstileLoader.render(…)`), and bundles that one alone.
 */
import { DEFAULT_CAPTCHA_HEADER } from "./captchaProblem";
import type {
  CaptchaProblem,
  CaptchaProblemProvider,
  CaptchaSolution,
} from "./captchaProblem";
import type {
  DomElement,
  DomForm,
  DomInput,
  DomSubmitEvent,
  PageElement,
  PageForm,
} from "./dom";
import { hcaptchaLoader } from "./hcaptcha";
import type {
  CaptchaLoader,
  CaptchaWidget,
  RenderCaptchaOptions,
} from "./loader";
import { powLoader } from "./powWidget";
import { recaptchaLoader } from "./recaptcha";
import { turnstileLoader } from "./turnstile";

/**
 * The built-in widgets, in the order a descriptor is matched. A new
 * provider is one module exporting its loader, and one entry here.
 */
const LOADERS: readonly CaptchaLoader[] = [
  turnstileLoader,
  hcaptchaLoader,
  recaptchaLoader,
  powLoader,
];

/** The built-in loader that draws `descriptor`, if any. */
function loaderFor(
  descriptor: CaptchaProblemProvider,
): CaptchaLoader | undefined {
  for (const loader of LOADERS) if (loader.accepts(descriptor)) return loader;
  return undefined;
}

/**
 * Draws a CAPTCHA in `element`: a refusal's entry
 * (`problem.captcha.providers[i]`), or one written by hand
 * (`{ provider: "turnstile", field: "cf-turnstile-response", data: { siteKey } }`).
 * Loads the provider's script first, with the page's nonce.
 *
 * Draws Turnstile, hCaptcha, reCAPTCHA v2 and v3 and the proof of work,
 * picked by the entry's field and data. Throws a `TypeError` for one it
 * cannot draw.
 */
export function renderCaptcha(
  element: PageElement,
  descriptor: CaptchaProblemProvider,
  options: RenderCaptchaOptions = {},
): CaptchaWidget {
  const loader = loaderFor(descriptor);
  if (loader === undefined) {
    throw new TypeError(
      `renderCaptcha(): no built-in widget draws "${descriptor.provider}" (field ${descriptor.field})`,
    );
  }
  return loader.render(element, descriptor, options);
}

/** Options for {@link attachCaptcha}. */
export interface AttachCaptchaOptions extends RenderCaptchaOptions {
  /** Where the widget is drawn. Default: a `<div>` added at the end of the form. */
  readonly element?: PageElement;
}

/** The value of `form`'s field `name`, `""` when it has none. */
function fieldValue(form: DomForm, name: string): string {
  const field = form.elements.namedItem(name) as { value?: unknown } | null;
  return typeof field?.value === "string" ? field.value : "";
}

/** Reports an error nothing awaits, as the page reports an uncaught one. */
function report(error: unknown): void {
  const reportError = (globalThis as { reportError?: (e: unknown) => void })
    .reportError;
  if (typeof reportError === "function") reportError(error);
  else
    queueMicrotask(() => {
      throw error;
    });
}

/**
 * Puts a CAPTCHA on a form: draws it, and when the form is sent before the
 * provider's field holds a token, holds the submission, waits for the
 * token (a v3 token and the proof of work's answer are made then), puts it
 * in the field and sends the form again. After each submission the widget
 * is reset, since every token is single use. Returns a function that takes
 * it off again.
 */
export function attachCaptcha(
  form: PageForm,
  descriptor: CaptchaProblemProvider,
  options: AttachCaptchaOptions = {},
): () => void {
  const page = form as unknown as DomForm;
  let holder = options.element as unknown as DomElement | undefined;
  let added: DomElement | undefined;
  if (holder === undefined) {
    added = page.ownerDocument.createElement("div");
    page.appendChild(added);
    holder = added;
  }
  // Needed where the DOM lib is loaded, and PageElement is HTMLElement.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  const widget = renderCaptcha(holder as PageElement, descriptor, options);
  const { field } = descriptor;
  let input: DomInput | undefined;
  /** After the submission's data is read: a fresh token for the next one. */
  const renew = (): void => {
    queueMicrotask(() => {
      if (input !== undefined) input.value = "";
      widget.reset();
    });
  };
  const onSubmit = (event: DomSubmitEvent): void => {
    if (fieldValue(page, field) !== "") {
      renew();
      return;
    }
    event.preventDefault();
    const submitter = event.submitter ?? null;
    widget
      .token()
      .then((token) => {
        let target = page.elements.namedItem(field) as DomInput | null;
        if (target === null) {
          input = page.ownerDocument.createElement("input") as DomInput;
          input.type = "hidden";
          input.name = field;
          page.appendChild(input);
          target = input;
        }
        target.value = token;
        page.requestSubmit(submitter);
      })
      .catch(report);
  };
  page.addEventListener("submit", onSubmit);
  return () => {
    page.removeEventListener("submit", onSubmit);
    widget.remove();
    input?.remove();
    added?.remove();
  };
}

/** Options for {@link solveCaptchaProblem}. */
export interface SolveCaptchaProblemOptions extends RenderCaptchaOptions {
  /** Where a widget the person solves is drawn (Turnstile, hCaptcha, reCAPTCHA v2); not needed for v3 or the proof of work. */
  readonly element?: PageElement;
}

/**
 * Solves a CAPTCHA refusal (`captcha_required`, or `captcha_failed` with a
 * fresh challenge): draws the first of its CAPTCHAs this page can, in
 * `element`, waits for the token, removes the widget, and resolves with
 * the token, the header to send it in and the provider it was solved with.
 * The proof of work is solved in a `Worker`, v3 executed at the rule's
 * action. Throws a `TypeError` when the page can draw none of them; rejects
 * when the widget fails.
 */
export async function solveCaptchaProblem(
  problem: CaptchaProblem,
  options: SolveCaptchaProblemOptions = {},
): Promise<CaptchaSolution> {
  for (const descriptor of problem.captcha.providers) {
    if (descriptor.data === null || descriptor.data === undefined) continue;
    const loader = loaderFor(descriptor);
    if (loader === undefined) continue;
    let widget: CaptchaWidget;
    try {
      widget = loader.render(
        (options.element ?? null) as PageElement,
        descriptor,
        options,
      );
    } catch (error) {
      // A widget that needs an element, without one: try the next.
      if (options.element === undefined && error instanceof TypeError) continue;
      throw error;
    }
    try {
      const token = await widget.token();
      return {
        header: problem.captcha.header ?? DEFAULT_CAPTCHA_HEADER,
        token,
        provider: descriptor.provider,
      };
    } finally {
      widget.remove();
    }
  }
  throw new TypeError(
    `solveCaptchaProblem(): this page draws none of the CAPTCHAs offered (${problem.captcha.providers.map((p) => p.provider).join(", ") || "none"})`,
  );
}
