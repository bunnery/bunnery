// What both idle examples do in the page: wait for a condition, fill a
// field as a reader types, press a button by its text.
import type { openView } from "../../jobs/shared/browser";

/** The view `openView` gives. */
export type View = Awaited<ReturnType<typeof openView>>;

/** Resolves true once `expression` holds in the page, false after 15 s. */
export function until(view: View, expression: string): Promise<boolean> {
  return view.evaluate<boolean>(`new Promise((resolve) => {
    const deadline = Date.now() + 15000;
    const poll = () => {
      let ok = false;
      try { ok = Boolean(${expression}); } catch {}
      if (ok) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  })`);
}

/** Types `value` into the field `selector`, as React hears a reader type. */
export function fill(
  view: View,
  selector: string,
  value: string,
): Promise<unknown> {
  return view.evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
}

/** Presses the button inside `scope` whose text is `text`. */
export function press(
  view: View,
  scope: string,
  text: string,
): Promise<unknown> {
  return view.evaluate(
    `[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((button) => button.textContent.trim() === ${JSON.stringify(text)}).click()`,
  );
}

/** The trimmed text of `selector`, or null. */
export function text(view: View, selector: string): Promise<string | null> {
  return view.evaluate<string | null>(
    `document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? null`,
  );
}
