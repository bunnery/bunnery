/**
 * The sign-in page's CAPTCHA in Chrome, against a real better-auth with
 * its `captcha` plugin: Turnstile's widget is a stand-in defined before
 * the page loads (so nothing is fetched from Cloudflare), and the plugin
 * verifies through a local stand-in for Turnstile's siteverify. Checked:
 * the CSP lets Turnstile's hosts in, the widget appears above the button
 * once the form is sent, at three widths with nothing overflowing, with a
 * short animation that reduced motion removes, its token reaches
 * better-auth's plugin, and the person is signed in.
 */
import type { AuthHost } from "./host";
import type { AuthViews } from "./browser";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { captcha } from "better-auth/plugins";
import { CHECK_WIDTH, SETTLE_ANIMATIONS } from "../../security/e2e/a11yChecks";
import { suiteName } from "../../security/e2e/harness";
import { chromePath, openViews } from "./browser";
import { startAuthHost } from "./host";

/** The sizes the page is checked at: phone, tablet, desktop. */
const SIZES = [
  [390, 844],
  [768, 1024],
  [1440, 900],
] as const;

/** The person the test signs in. */
const EMAIL = "jane@example.com";
const PASSWORD = "a-long-enough-password";

/** Turnstile's API as its script defines it: a "Verify" button that solves it. */
const FAKE_TURNSTILE = `
window.__captcha = { drawn: [], resets: 0, solved: 0 };
window.turnstile = {
  render(element, params) {
    window.__captcha.drawn.push({ sitekey: params.sitekey, action: params.action });
    const button = document.createElement("button");
    button.type = "button";
    button.className = "fake-turnstile";
    button.textContent = "Verify you are human";
    button.addEventListener("click", () => {
      window.__captcha.solved += 1;
      params.callback("e2e-token-" + window.__captcha.solved);
    });
    element.append(button);
    return "widget-1";
  },
  reset() { window.__captcha.resets += 1; },
  remove() {},
};`;

describe.skipIf(chromePath === undefined)(
  suiteName("the sign-in page's CAPTCHA in Chrome"),
  () => {
    let host: AuthHost;
    let browser: AuthViews;
    let siteverify: ReturnType<typeof Bun.serve>;
    const verified: Record<string, string>[] = [];

    beforeAll(async () => {
      siteverify = Bun.serve({
        port: 0,
        fetch: async (request) => {
          const body = (await request.json()) as Record<string, string>;
          verified.push(body);
          return Response.json({
            success: body.response?.startsWith("e2e-token-") === true,
            action: "sign_in",
            hostname: "127.0.0.1",
          });
        },
      });
      host = await startAuthHost({
        auth: { emailAndPassword: { enabled: true } },
        plugins: () => [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: "captcha-secret-not-real",
            expectedAction: "sign_in",
            siteVerifyURLOverride: `http://127.0.0.1:${siteverify.port}/siteverify`,
          }),
        ],
        ui: {
          afterSignIn: "/after",
          captcha: { siteKey: "1x00000000000000000000AA" },
        },
      });
      await host.auth.api.signUpEmail({
        body: { name: "Jane Doe", email: EMAIL, password: PASSWORD },
      });
      browser = openViews(host.origin, "captcha", SIZES);
      for (const page of browser.views) {
        // A CDP session starts with the first navigation.
        await page.view.navigate("about:blank");
        await page.view.cdp("Page.addScriptToEvaluateOnNewDocument", {
          source: FAKE_TURNSTILE,
        });
      }
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
      await host?.close();
      await siteverify?.stop(true);
    }, 30_000);

    it("lets Turnstile's hosts into the page's CSP", async () => {
      const response = await fetch(`${host.origin}/auth/sign-in`);
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("script-src 'self'");
      expect(csp).toMatch(
        /script-src [^;]*https:\/\/challenges\.cloudflare\.com/,
      );
      expect(csp).toContain(
        "frame-src 'self' https://challenges.cloudflare.com",
      );
    });

    for (const [index, [width]] of SIZES.entries()) {
      it(`at ${width} px, draws the widget above the button once the form is sent, and signs in with its token`, async () => {
        const page = browser.views[index]!;
        await page.view.cdp("Network.clearBrowserCookies", {});
        await page.open("/auth/sign-in");
        expect(
          await page.evaluate<number>("window.__captcha.drawn.length"),
        ).toBe(0);
        await page.fill("identifier", EMAIL);
        await page.fill("password", PASSWORD);
        await page.press("Sign in");
        await page.waitFor(".fake-turnstile");
        await page.waitForText("Complete the check below to continue.");
        expect(
          await page.evaluate<unknown>("window.__captcha.drawn[0]"),
        ).toEqual({ sitekey: "1x00000000000000000000AA", action: "sign_in" });
        // Above the button, inside the page, and nothing wider than it.
        expect(
          await page.evaluate<boolean>(`(() => {
            const widget = document.querySelector(".fake-turnstile").getBoundingClientRect();
            const button = document.querySelector("button[type=submit]").getBoundingClientRect();
            return widget.bottom <= button.top && widget.left >= 0;
          })()`),
        ).toBe(true);
        // It arrives with a short animation, and none under reduced motion.
        const animation = `getComputedStyle(document.querySelector(".auth-captcha")).animationName`;
        expect(await page.evaluate<string>(animation)).not.toBe("none");
        await page.motion(true);
        expect(await page.evaluate<string>(animation)).toBe("none");
        await page.motion(false);
        await page.evaluate(SETTLE_ANIMATIONS);
        expect(await page.evaluate<string[]>(CHECK_WIDTH)).toEqual([]);
        const before = verified.length;
        await page.press("Verify you are human");
        await page.waitForText("Landed at /after");
        expect(verified.length).toBe(before + 1);
        expect(verified.at(-1)?.response).toMatch(/^e2e-token-/);
        expect(verified.at(-1)?.secret).toBe("captcha-secret-not-real");
        expect(
          page.console.filter((line) =>
            line.includes("Content Security Policy"),
          ),
        ).toEqual([]);
      }, 60_000);
    }
  },
);
