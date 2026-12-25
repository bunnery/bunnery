/**
 * The sign-in pages' Chrome views (`Bun.WebView`), one per size, each with
 * its own profile, and the few actions the e2e tests take: open a page and
 * wait for it, fill a field, press a button by its name, read text, switch
 * the colour scheme and `prefers-reduced-motion`.
 */
import { chromeProfile } from "../../jobs/e2e/profile";
import { chromePath } from "../../security/e2e/harness";

export { chromePath };

/** One view and what the tests do with it. */
export interface AuthView {
  /** The view. */
  readonly view: Bun.WebView;
  /** Opens `path` on the host and waits for `selector` (an `h1` by default). */
  readonly open: (path: string, selector?: string) => Promise<void>;
  /** Waits for `selector` to exist, 15 s at most. */
  readonly waitFor: (selector: string) => Promise<void>;
  /** Waits until the page shows `text` somewhere, 15 s at most. */
  readonly waitForText: (text: string) => Promise<void>;
  /** Types `text` into the field named `name` (its `name` attribute), replacing what it held. */
  readonly fill: (name: string, text: string) => Promise<void>;
  /** Clicks the enabled button or link whose text is `label`. */
  readonly press: (label: string) => Promise<void>;
  /** Runs `script` in the page. */
  readonly evaluate: <T>(script: string) => Promise<T>;
  /** The page's path and query. */
  readonly where: () => Promise<string>;
  /** Sets `prefers-reduced-motion` (it lasts across navigations). */
  readonly motion: (reduced: boolean) => Promise<void>;
  /** What the page logged, newest last. */
  readonly console: string[];
}

/** The views made, to close. */
export interface AuthViews {
  /** One per size, in order. */
  readonly views: readonly AuthView[];
  /** Closes every view and removes its profile. */
  readonly close: () => Promise<void>;
}

/** Opens a view per size on `origin`. */
export function openViews(
  origin: string,
  label: string,
  sizes: readonly (readonly [number, number])[],
): AuthViews {
  const profiles = sizes.map(([width]) =>
    chromeProfile(`auth-${label}-${width}`),
  );
  const views = sizes.map(([width, height], index): AuthView => {
    const log: string[] = [];
    const view = new Bun.WebView({
      backend: {
        type: "chrome",
        url: false,
        path: chromePath!,
        argv: ["--use-gl=disabled"],
      },
      dataStore: profiles[index]!.dataStore,
      width,
      height,
      console: (type, ...args) => {
        log.push(`${type}: ${args.map(String).join(" ")}`);
      },
    });
    const until = async (script: string, what: string) => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        // A navigation still committing answers "target navigated": not yet.
        const done = await view.evaluate<boolean>(script).catch(() => false);
        if (done) return;
        await Bun.sleep(50);
      }
      throw new Error(
        `${what} never came at ${view.url}\nconsole:\n${log.slice(-20).join("\n")}`,
      );
    };
    const waitFor = (selector: string) =>
      until(
        `document.querySelector(${JSON.stringify(selector)}) !== null`,
        selector,
      );
    return {
      view,
      console: log,
      waitFor,
      waitForText: (text) =>
        until(
          `document.body.innerText.includes(${JSON.stringify(text)})`,
          `“${text}”`,
        ),
      open: async (path, selector = "h1") => {
        await view.navigate(`${origin}${path}`);
        await waitFor(selector);
      },
      fill: async (name, text) => {
        const selector = `[name=${JSON.stringify(name)}]`;
        await waitFor(selector);
        await view.evaluate(
          `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select?.(); })()`,
        );
        await view.press("Backspace");
        if (text !== "") await view.type(text);
      },
      press: async (label) => {
        const find = `(() => {
          for (const el of document.querySelectorAll("button, a")) {
            if (el.textContent.trim() !== ${JSON.stringify(label)} || el.disabled) continue;
            if (el.closest("[aria-hidden=true]")) continue;
            el.scrollIntoView({ block: "center" });
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
          return null;
        })()`;
        const deadline = Date.now() + 15_000;
        let at: { x: number; y: number } | null = null;
        while (at === null && Date.now() < deadline) {
          at = await view
            .evaluate<{ x: number; y: number } | null>(find)
            .catch(() => null);
          if (at === null) await Bun.sleep(50);
        }
        if (at === null) {
          throw new Error(`no enabled “${label}” at ${view.url}`);
        }
        await view.click(at.x, at.y);
      },
      evaluate: (script) => view.evaluate(script),
      where: () => view.evaluate<string>("location.pathname + location.search"),
      motion: async (reduced) => {
        await view.cdp("Emulation.setEmulatedMedia", {
          features: [
            {
              name: "prefers-reduced-motion",
              value: reduced ? "reduce" : "no-preference",
            },
          ],
        });
      },
    };
  });
  return {
    views,
    close: async () => {
      for (const each of views) each.view.close();
      for (const profile of profiles) await profile.remove();
    },
  };
}

/**
 * Leaves `page` signed out, whatever an earlier test left: the sign-out page
 * offers its button only to a session, and a link to sign in otherwise. So a
 * test that starts signed out passes in any order (`bun test --randomize`).
 */
export async function ensureSignedOut(page: AuthView): Promise<void> {
  await page.open("/auth/sign-out", ".auth-submit");
  const signedIn = await page.evaluate<boolean>(
    `document.querySelector("button.auth-submit") !== null`,
  );
  if (!signedIn) return;
  await page.press("Sign out");
  await page.waitForText("You're signed out.");
}
