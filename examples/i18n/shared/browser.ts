import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

/**
 * Headless Chrome for the examples that run in a browser, through
 * `Bun.WebView`. An example skips itself (and still passes) when this Bun
 * has no `Bun.WebView`, no Chrome is found, or `EXAMPLE_BROWSER=0`.
 */

/** Prints the `skipped:` line `run-all.ts` looks for, and exits cleanly. */
export function skip(reason: string): never {
  console.log(`skipped: ${reason}`);
  process.exit(0);
}

/** The path of a Chrome to drive, or a skip when there is none. */
export function chromeOrSkip(): string {
  if (process.env.EXAMPLE_BROWSER === "0") skip("EXAMPLE_BROWSER=0");
  if (typeof (Bun as { WebView?: unknown }).WebView !== "function") {
    skip(`this Bun (${Bun.version}) has no Bun.WebView`);
  }
  const chromePath = [
    process.env.BUN_CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((path) => typeof path === "string" && path !== "" && existsSync(path));
  if (chromePath === undefined) skip("no Chrome found (set BUN_CHROME_PATH)");
  return chromePath;
}

/**
 * Opens a headless Chrome page with a profile of its own, removed when the
 * process exits. GL is off so Chrome never opens the desktop's display.
 */
export async function openView(
  chromePath: string,
  pageConsole: string[],
): Promise<Bun.WebView> {
  const profile = mkdtempSync(
    join(tmpdir(), `bunnery-i18n-example-p${process.pid}-`),
  );
  process.on("exit", () => rmSync(profile, { recursive: true, force: true }));
  try {
    const view = new Bun.WebView({
      backend: {
        type: "chrome",
        url: false,
        path: chromePath,
        argv: ["--use-gl=disabled"],
      },
      dataStore: { directory: profile },
      width: 1024,
      height: 768,
      console: (type, ...args) =>
        void pageConsole.push(`${type}: ${args.map(String).join(" ")}`),
    });
    await view.navigate("about:blank");
    return view;
  } catch (error) {
    skip(`Chrome at ${chromePath} did not start: ${String(error)}`);
  }
}

/** Page-side: resolves once `predicate` (a page expression) is true, or `false` after `ms`. */
export function until(predicate: string, ms = 10_000): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const poll = () => {
      let ok = false;
      try { ok = Boolean(${predicate}); } catch {}
      if (ok) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 20);
    };
    poll();
  })`;
}
