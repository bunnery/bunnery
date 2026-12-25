/**
 * End-to-end, the sign-in pages in a host's page, in headless Chrome
 * (`Bun.WebView`) against a real better-auth:
 *
 * - **The mount** (`../app/hosts/mountHost.ts`, `mountAuthUi` under a host
 *   header): the pages draw in their `[data-bun-ui="auth"]` root, a link
 *   moves between them without a page load, and signing in calls the
 *   host's `onSignedIn` with where the person goes, again without one.
 * - **One page in the host's layout** (`../app/hosts/embedHost.tsx`,
 *   `<SignInForm>` over `<AuthUiProvider>` in a host React app): the form
 *   under the host's own `h1`, the tab's title kept, "Create one" handed to
 *   the host's router at its `hrefs` entry, and signing in seen by the
 *   host's header through `useAuthUi()`.
 * - At 390, 768 and 1440 px: no sideways scroll, readable contrast, and the
 *   page's landmarks and names.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { BuildArtifact } from "bun";
import type { AuthView, AuthViews } from "./browser";
import type { AuthHost } from "./host";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { buildAssets, uiEntry } from "../../../lib/kit/assets";
import {
  CHECK_CONTRAST,
  CHECK_STRUCTURE,
  CHECK_WIDTH,
  SETTLE_ANIMATIONS,
} from "../../security/e2e/a11yChecks";
import { suiteName } from "../../security/e2e/harness";
import { chromePath, openViews } from "./browser";
import { startAuthHost } from "./host";

/** The sizes the pages are checked at: a phone, a tablet, a desktop. */
const SIZES = [
  [390, 844],
  [768, 1024],
  [1440, 900],
] as const;

/** The person who signs in. */
const EMAIL = "ada@example.com";
const PASSWORD = "a-long-enough-password";

/** A fixture page: the host's header, then `body`, with the scoped stylesheet and `script`. */
function hostPage(body: string, script: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Host page</title><link rel="stylesheet" href="/fixture/files/mount.css"><style>body{margin:0;font-family:system-ui}.host-header{display:flex;gap:1rem;padding:1rem;background:#0b3d2e;color:#fff}.host-header a{color:#fff}.host-main{padding:0.5rem}</style></head><body>${body}<script type="module" src="/fixture/files/${script}"></script></body></html>`;
}

/** The mount's page: the pages draw their own `main`, so the host puts them beside its header. */
const MOUNT_PAGE = hostPage(
  `<header class="host-header"><nav aria-label="Host"><a href="/">Host home</a></nav></header><div id="pages"></div>`,
  "mountHost.js",
);

/**
 * The single page's host: its React app draws the header and the `main`,
 * padded 0.5rem, not the pages' own frame's 1rem, so a rule that assumes the
 * frame's padding shows as a sideways scroll on a phone.
 */
const EMBED_PAGE = hostPage(`<div id="app"></div>`, "embedHost.js");

/** The structure lines a fixture page may have: the host's banner is a `header` with no `role`. */
const HOST_ALLOWED = new Set(["landmark: no banner (header)"]);

describe.skipIf(chromePath === undefined)(
  suiteName("the sign-in pages in a host's page, in Chrome"),
  () => {
    let host: AuthHost;
    let browser: AuthViews;
    const files = new Map<string, { body: string; type: string }>();

    beforeAll(async () => {
      const assets = await buildAssets({
        entry: uiEntry("auth"),
        sourcemap: "none",
        mount: "auth",
      });
      const css = assets.files.get(assets.mount!.css[0]!)!;
      files.set("mount.css", {
        body: new TextDecoder().decode(css.body),
        type: "text/css",
      });
      const fixtures = join(import.meta.dir, "..", "app", "hosts");
      const built = await Bun.build({
        entrypoints: [
          join(fixtures, "mountHost.ts"),
          join(fixtures, "embedHost.tsx"),
        ],
        root: fixtures,
        target: "browser",
        format: "esm",
        splitting: true,
        minify: true,
        naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]" },
        define: { "process.env.NODE_ENV": '"production"' },
        throw: false,
      });
      if (!built.success)
        throw new AggregateError(built.logs, "fixture build failed");
      for (const output of built.outputs as BuildArtifact[]) {
        files.set(basename(output.path), {
          body: await output.text(),
          type: output.path.endsWith(".css") ? "text/css" : "text/javascript",
        });
      }
      host = await startAuthHost({
        auth: { emailAndPassword: { enabled: true } },
        ui: { afterSignIn: "/after" },
        routes: (app) => {
          app.get("/fixture/files/:file", (req, res) => {
            const file = files.get(req.params.file);
            if (file === undefined) {
              res.status(404).send("no such file");
              return;
            }
            res.type(file.type).send(file.body);
          });
          for (const [path, html] of [
            ["/fixture/mount", MOUNT_PAGE],
            ["/fixture/mount/{*rest}", MOUNT_PAGE],
            ["/fixture/embed", EMBED_PAGE],
          ] as const) {
            app.get(path, (_req, res) => {
              res.type("html").send(html);
            });
          }
        },
      });
      await host.auth.api.signUpEmail({
        body: { name: "Ada", email: EMAIL, password: PASSWORD },
      });
      browser = openViews(host.origin, "embedding", SIZES);
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    }, 30_000);

    /** Signs the views out, by dropping the browser's cookies (on the host's plain page: CDP needs one open). */
    async function signOut(page: AuthView) {
      await page.open("/signed-out");
      await page.view.cdp("Network.clearBrowserCookies", {});
    }

    /** The page's structure, width and contrast problems, prefixed with `label`. */
    async function check(page: AuthView, label: string, allowed: Set<string>) {
      await page.evaluate(SETTLE_ANIMATIONS);
      const lines = [
        ...(await page.evaluate<string[]>(CHECK_STRUCTURE)).filter(
          (line) => !allowed.has(line),
        ),
        ...(await page.evaluate<string[]>(CHECK_WIDTH)),
        ...(await page.evaluate<string[]>(CHECK_CONTRAST)),
      ];
      return lines.map((line) => `${label}: ${line}`);
    }

    for (const [index, [width]] of SIZES.entries()) {
      it(`at ${width} px, the mount and the single page fit, with their landmarks, names and contrast`, async () => {
        const page = browser.views[index]!;
        await signOut(page);
        const problems: string[] = [];
        await page.open("/fixture/mount/sign-in", "[name=identifier]");
        expect(
          await page.evaluate<boolean>(
            `document.querySelector('[data-bun-ui="auth"]')?.contains(document.querySelector("[name=identifier]")) === true`,
          ),
        ).toBe(true);
        problems.push(...(await check(page, "mount", HOST_ALLOWED)));
        await page.open("/fixture/embed", "[name=identifier]");
        problems.push(...(await check(page, "single page", HOST_ALLOWED)));
        expect(problems).toEqual([]);
      }, 60_000);
    }

    it("the mount moves between pages without a page load, and signs in through onSignedIn", async () => {
      const page = browser.views[2]!;
      await signOut(page);
      await page.open("/fixture/mount/sign-in", "[name=identifier]");
      const loadedAt = await page.evaluate<number>("window.__host.loadedAt");
      await page.press("Create one");
      await page.waitForText("Create your account");
      expect(await page.where()).toBe("/fixture/mount/sign-up");
      await page.evaluate("history.back()");
      await page.waitFor("[name=identifier]");
      await page.fill("identifier", EMAIL);
      await page.fill("password", PASSWORD);
      await page.press("Sign in");
      await page.evaluate(
        `new Promise((done) => { const tick = () => window.__host.signedIn.length > 0 ? done(true) : setTimeout(tick, 50); tick(); })`,
      );
      expect(await page.evaluate<string[]>("window.__host.signedIn")).toEqual([
        "/after",
      ]);
      expect(await page.evaluate<number>("window.__host.loadedAt")).toBe(
        loadedAt,
      );
    }, 60_000);

    it("the single page sits under the host's heading, hands its links to the host, and the host's header sees the sign-in", async () => {
      const page = browser.views[2]!;
      await signOut(page);
      await page.open("/fixture/embed", "[name=identifier]");
      expect(await page.evaluate<string>("document.title")).toBe("Host page");
      expect(
        await page.evaluate<string[]>(
          `[...document.querySelectorAll("h1, h2")].map((h) => h.tagName + " " + h.textContent)`,
        ),
      ).toEqual(["H1 Host login", "H2 Sign in"]);
      // The host's background shows through the page's root; the card keeps its own.
      expect(
        await page.evaluate<string[]>(
          `[document.querySelector('[data-bun-ui="auth"]'), document.querySelector(".auth-card")].map((el) => getComputedStyle(el).backgroundColor)`,
        ),
      ).toEqual([
        "rgba(0, 0, 0, 0)",
        expect.not.stringMatching(/^rgba\(0, 0, 0, 0\)$/),
      ]);
      await page.press("Create one");
      expect(await page.evaluate<string[]>("window.__host.moves")).toEqual([
        "/register",
      ]);
      expect(await page.where()).toBe("/fixture/embed");
      await page.fill("identifier", EMAIL);
      await page.fill("password", PASSWORD);
      await page.press("Sign in");
      await page.waitForText(EMAIL);
      expect(
        await page.evaluate<string>(
          "document.getElementById('who').textContent",
        ),
      ).toBe(EMAIL);
      expect(await page.evaluate<string[]>("window.__host.signedIn")).toEqual([
        "/after",
      ]);
    }, 60_000);

    it("logged no console error", () => {
      const errors = browser.views.flatMap((page) =>
        page.console.filter((line) => /error/i.test(line)),
      );
      expect(errors).toEqual([]);
    });
  },
);
