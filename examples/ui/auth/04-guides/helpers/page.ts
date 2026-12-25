/**
 * What the guides' browser examples do on a page: wait for text, fill a
 * field as a person types, read a computed colour, measure the page's width,
 * and set the media features a person's system sets. Page-side code is
 * passed as strings, as `../../../jobs/shared/browser.ts` does.
 */

/** Page-side: resolves `true` once the page's text contains `text`, `false` after `ms`. */
export function waitForText(text: string, ms = 15_000): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const poll = () => {
      if (document.body && document.body.innerText.includes(${JSON.stringify(text)})) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  })`;
}

/** Types `value` into the field named `name`, as a person would: focus, then keys. */
export async function fill(
  view: Bun.WebView,
  name: string,
  value: string,
): Promise<void> {
  await view.evaluate(
    `document.querySelector(${JSON.stringify(`[name="${name}"]`)}).focus()`,
  );
  await view.type(value);
}

/** The labels of the visible form fields, in order. */
export function fieldLabels(view: Bun.WebView): Promise<string[]> {
  return view.evaluate<string[]>(
    `[...document.querySelectorAll("form label")].map((label) => label.textContent.replace("*", "").trim()).filter(Boolean)`,
  );
}

/** A computed style property of the first element `selector` matches, or `null` when none does. */
export function styleOf(
  view: Bun.WebView,
  selector: string,
  property: string,
): Promise<string | null> {
  return view.evaluate<string | null>(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? getComputedStyle(el).getPropertyValue(${JSON.stringify(property)}) : null; })()`,
  );
}

/** Whether the page scrolls sideways: its content is wider than the window. */
export function scrollsSideways(view: Bun.WebView): Promise<boolean> {
  return view.evaluate<boolean>(
    "document.documentElement.scrollWidth > window.innerWidth",
  );
}

/** Sets the system's colour scheme and motion preference the page sees. */
export async function emulate(
  view: Bun.WebView,
  media: { colorScheme?: "light" | "dark"; reducedMotion?: boolean },
): Promise<void> {
  await view.cdp("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: media.colorScheme ?? "light" },
      {
        name: "prefers-reduced-motion",
        value: media.reducedMotion === true ? "reduce" : "no-preference",
      },
    ],
  });
}

/** The page's console lines that report an error. */
export function consoleErrors(pageConsole: readonly string[]): string[] {
  return pageConsole.filter((line) => /^error\b/i.test(line));
}

/**
 * Waits, from Bun, until `expression` is true on the page, asking afresh
 * every 100 ms; `false` after `ms`. Unlike the page-side waits, it survives
 * a navigation the page starts itself (a sign-in that reloads, a form that
 * goes to the next page), where a promise still pending on the old document
 * fails with "Inspected target navigated or closed".
 */
export async function eventually(
  view: Bun.WebView,
  expression: string,
  ms = 15_000,
): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const now = await view
      .evaluate<boolean>(
        `(() => { try { return Boolean(${expression}); } catch { return false; } })()`,
      )
      .catch(() => false);
    if (now) return true;
    await Bun.sleep(100);
  }
  return false;
}
