/**
 * End-to-end, a mount's theme colours and the stable custom properties in
 * headless Chrome (`Bun.WebView`), on a host page whose CSP allows no
 * inline style (`style-src 'self'`):
 *
 * - **The theme object** (`app/kit/themeColors.ts`, as the mounts apply it)
 *   colours the UI's primary button with the light accent, then the dark
 *   one when the root's `data-theme` turns dark (the UI's toggle), and back;
 *   the host's own button and `<html>` keep their colours throughout. The
 *   control is the same page without the colours: the built-in accent.
 * - **The documented CSS surface**: a host stylesheet setting `--accent` on
 *   `[data-bun-ui="jobs"]`, in both schemes as the README shows, reaches the
 *   button in each, with the control of the light rule alone, which the
 *   dark scheme does not see.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { buildAssets, uiEntry } from "../../../lib/kit/assets";
import { chromeProfile } from "../../jobs/e2e/profile";

/** Where Chrome may be, in search order. */
const CHROME_CANDIDATES = [
  process.env.BUN_CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter((path): path is string => typeof path === "string" && path !== "");
const chromePath = CHROME_CANDIDATES.find((path) => existsSync(path));

/** The host's CSP: scripts and styles from its own origin only, no inline style. */
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'";

/** The colours the theme object sets. */
const LIGHT_ACCENT = "rgb(15, 118, 110)";
const DARK_ACCENT = "rgb(45, 212, 191)";

/** The page's script: applies a theme object to the root with the kit's function. */
const ENTRY = `
import { followThemeColors } from ${JSON.stringify(join(import.meta.dir, "..", "..", "..", "app", "kit", "themeColors.ts"))};
document.addEventListener("securitypolicyviolation", (event) => {
  void fetch("/report", { method: "POST", body: event.violatedDirective });
});
const root = document.getElementById("root");
if (new URL(location.href).searchParams.has("colors")) {
  followThemeColors(root, {
    light: { accent: "#0f766e" },
    dark: { accent: "#2dd4bf" },
  });
}
document.body.dataset.ready = "yes";
`;

/** A host stylesheet setting the accent in both schemes, as the README shows. */
const SURFACE_CSS = `
[data-bun-ui="jobs"] { --accent: #0f766e; }
@media (prefers-color-scheme: dark) {
  [data-bun-ui="jobs"]:not([data-theme="light"]) { --accent: #2dd4bf; }
}
[data-bun-ui="jobs"][data-theme="dark"] { --accent: #2dd4bf; }
`;

/** The host's own markup and the UI's root, holding a primary button. */
const BODY = `<button type="button" class="btn btn-primary" id="host-btn">Host</button>
<div data-bun-ui="jobs" id="root" data-theme="light"><button type="button" class="btn btn-primary" id="btn">Save</button></div>`;

/** A page linking `sheets` and the script. */
function page(sheets: readonly string[]): string {
  const links = sheets
    .map((href) => `<link rel="stylesheet" href="${href}">`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8">${links}<script type="module" src="/app.js"></script></head><body>${BODY}</body></html>`;
}

describe.skipIf(chromePath === undefined)(
  `a mount's theme colours in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let server: ReturnType<typeof Bun.serve> | undefined;
    let origin = "";
    let view: Bun.WebView | undefined;
    let profile: ReturnType<typeof chromeProfile> | undefined;
    const violations: string[] = [];

    beforeAll(async () => {
      const assets = await buildAssets({
        entry: uiEntry("jobs"),
        sourcemap: "none",
        mount: "jobs",
      });
      const mountCss = new TextDecoder().decode(
        assets.files.get(assets.mount!.css[0])!.body,
      );
      const dir = mkdtempSync(join(tmpdir(), "theme-colors-e2e-"));
      const entry = join(dir, "entry.ts");
      await Bun.write(entry, ENTRY);
      const built = await Bun.build({
        entrypoints: [entry],
        target: "browser",
      });
      rmSync(dir, { recursive: true, force: true });
      if (!built.success)
        throw new Error(built.logs.map((log) => log.message).join("\n"));
      const script = await built.outputs[0].text();
      const respond = (body: string, type: string) =>
        new Response(body, {
          headers: { "content-type": type, "content-security-policy": CSP },
        });
      server = Bun.serve({
        port: 0,
        async fetch(req) {
          const url = new URL(req.url);
          switch (url.pathname) {
            case "/app.js":
              return respond(script, "text/javascript");
            case "/mount.css":
              return respond(mountCss, "text/css");
            case "/surface.css":
              return respond(SURFACE_CSS, "text/css");
            case "/light-only.css":
              return respond(SURFACE_CSS.split("@media")[0], "text/css");
            case "/report":
              violations.push(await req.text());
              return new Response(null, { status: 204 });
            case "/themed":
              return respond(page(["/mount.css"]), "text/html");
            case "/surface":
              return respond(page(["/mount.css", "/surface.css"]), "text/html");
            case "/light-only":
              return respond(
                page(["/mount.css", "/light-only.css"]),
                "text/html",
              );
            default:
              return new Response("no", { status: 404 });
          }
        },
      });
      origin = `http://127.0.0.1:${server.port}`;
      profile = chromeProfile("theme-colors");
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath!,
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: 1024,
        height: 600,
      });
    }, 120_000);

    // Closing Chrome can outlast bun:test's 5 s default on a loaded machine.
    afterAll(async () => {
      view?.close();
      await profile?.remove();
      await server?.stop(true);
    }, 30_000);

    /** Opens `path` and waits for its script to have run. */
    async function open(path: string): Promise<void> {
      await view!.navigate(`${origin}${path}`);
      await view!.evaluate<boolean>(
        `new Promise((resolve) => { const done = () => document.body.dataset.ready === "yes" && document.readyState === "complete"; if (done()) return resolve(true); const timer = setInterval(() => { if (done()) { clearInterval(timer); resolve(true); } }, 10); })`,
      );
    }

    /** The two buttons' backgrounds after the root's `data-theme` is set to `scheme`. */
    async function backgrounds(
      scheme: "light" | "dark",
    ): Promise<{ ui: string; host: string; html: string }> {
      return JSON.parse(
        await view!.evaluate<string>(`new Promise((resolve) => {
          document.getElementById("root").dataset.theme = ${JSON.stringify(scheme)};
          setTimeout(() => resolve(JSON.stringify({
            ui: getComputedStyle(document.getElementById("btn")).backgroundColor,
            host: getComputedStyle(document.getElementById("host-btn")).backgroundColor,
            html: getComputedStyle(document.documentElement).getPropertyValue("--accent"),
          })), 400);
        })`),
      ) as { ui: string; host: string; html: string };
    }

    it("the theme object colours the UI in each scheme, set from script under a CSP with no inline style, and nothing of the host's", async () => {
      await open("/themed?colors");
      const hostBefore = (await backgrounds("light")).host;
      expect(await backgrounds("light")).toEqual({
        ui: LIGHT_ACCENT,
        host: hostBefore,
        html: "",
      });
      expect(await backgrounds("dark")).toEqual({
        ui: DARK_ACCENT,
        host: hostBefore,
        html: "",
      });
      expect((await backgrounds("light")).ui).toBe(LIGHT_ACCENT);
      expect(violations, "CSP violations").toEqual([]);
    }, 60_000);

    it("negative control: without the colours, the built-in accent", async () => {
      await open("/themed");
      const light = await backgrounds("light");
      expect(light.ui).not.toBe(LIGHT_ACCENT);
      expect((await backgrounds("dark")).ui).not.toBe(DARK_ACCENT);
    }, 60_000);

    it("the README's host stylesheet sets --accent in both schemes; the light rule alone does not reach dark", async () => {
      await open("/surface");
      expect((await backgrounds("light")).ui).toBe(LIGHT_ACCENT);
      expect((await backgrounds("dark")).ui).toBe(DARK_ACCENT);
      await open("/light-only");
      expect((await backgrounds("light")).ui).toBe(LIGHT_ACCENT);
      expect((await backgrounds("dark")).ui).not.toBe(LIGHT_ACCENT);
    }, 60_000);
  },
);
