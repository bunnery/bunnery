/**
 * Signing in without a password in Chrome, over a REAL better-auth with its
 * `magic-link` and `email-otp` plugins on SQLite (`host.ts`): the sign-in
 * page lists both under the password form; a sign-in link from the mail
 * sink signs the person in and lands where they were going; a sign-in code
 * from the sink, typed into the code field, does the same; and the way last
 * used is marked on the sign-in page by better-auth's own cookie. Both pages
 * are then checked at 390, 768 and 1440 px in the light and the dark
 * scheme, as the core pages are.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH`).
 */
import type { AuthHost } from "./host";
import type { AuthViews } from "./browser";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { emailOTP, lastLoginMethod, magicLink } from "better-auth/plugins";
import {
  CHECK_CONTRAST,
  CHECK_STRUCTURE,
  CHECK_WIDTH,
  SETTLE_ANIMATIONS,
} from "../../security/e2e/a11yChecks";
import { suiteName } from "../../security/e2e/harness";
import { chromePath, ensureSignedOut, openViews } from "./browser";
import { startAuthHost } from "./host";

/** The sizes every page is checked at: phone, tablet, desktop. */
const SIZES = [
  [390, 844],
  [768, 1024],
  [1440, 900],
] as const;

/** The pages have no navigation and, without a brand, no banner: a card alone. */
const FRAMELESS = new Set(["landmark: no nav", "landmark: no banner (header)"]);

/** The person the test signs up. */
const EMAIL = "jane@example.com";

describe.skipIf(chromePath === undefined)(
  suiteName("signing in without a password in Chrome"),
  () => {
    let host: AuthHost;
    let browser: AuthViews;

    beforeAll(async () => {
      host = await startAuthHost({
        auth: { emailAndPassword: { enabled: true } },
        plugins: (send) => [
          magicLink({
            sendMagicLink: async ({ email, url, token }) => {
              send({ kind: "magic-link", to: email, url, token });
            },
          }),
          emailOTP({
            sendVerificationOTP: async ({ email, otp, type }) => {
              if (type === "sign-in") {
                send({ kind: "sign-in-code", to: email, url: "", token: otp });
              }
            },
          }),
          lastLoginMethod(),
        ],
        ui: { afterSignIn: "/after" },
      });
      await host.auth.api.signUpEmail({
        body: {
          name: "Jane Doe",
          email: EMAIL,
          password: "a-long-enough-password",
        },
      });
      browser = openViews(host.origin, "passwordless", SIZES);
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    }, 30_000);

    /** The desktop view. */
    const desk = () => browser.views[2]!;

    it("signs in with a link from the e-mail, and lands where the person was going", async () => {
      const page = desk();
      await ensureSignedOut(page);
      await page.open("/auth/sign-in?returnTo=%2Freports");
      await page.press("E-mail me a sign-in link");
      await page.fill("email", EMAIL);
      await page.press("E-mail me a link");
      await page.waitForText(
        `If ${EMAIL} can sign in here, we've sent it a link that signs you in.`,
      );
      const mail = await host.nextMail("magic-link", EMAIL);
      await page.view.navigate(mail.url);
      await page.waitForText("Landed at /reports");
    }, 60_000);

    it("signs in with a code from the e-mail, and marks it as the way last used", async () => {
      const page = desk();
      await ensureSignedOut(page);
      await page.open("/auth/sign-in");
      await page.press("E-mail me a sign-in code");
      await page.fill("email", EMAIL);
      await page.press("E-mail me a code");
      await page.waitForText(`Enter the 6-digit code we sent to ${EMAIL}.`);
      const mail = await host.nextMail("sign-in-code", EMAIL);
      await page.fill("code", mail.token);
      await page.waitForText("Landed at /after");

      await ensureSignedOut(page);
      await page.open("/auth/sign-in");
      const badge = await page.evaluate<string | null>(
        `[...document.querySelectorAll(".auth-methods a")].find((a) => a.textContent.includes("E-mail me a sign-in code"))?.querySelector(".provider-button-last")?.textContent ?? null`,
      );
      expect(badge).toBe("Last used");
    }, 60_000);

    for (const [index, [width]] of SIZES.entries()) {
      it(`the sign-in page with its other ways, and the link and code pages, at ${width} px, light and dark`, async () => {
        const page = browser.views[index]!;
        await ensureSignedOut(page);
        const problems: string[] = [];
        for (const path of [
          "/auth/sign-in",
          "/auth/sign-in/link",
          "/auth/sign-in/code",
        ]) {
          await page.open(path);
          await page.evaluate(SETTLE_ANIMATIONS);
          problems.push(
            ...(await page.evaluate<string[]>(CHECK_STRUCTURE))
              .filter((line) => !FRAMELESS.has(line))
              .map((line) => `${path}: ${line}`),
            ...(await page.evaluate<string[]>(CHECK_WIDTH)).map(
              (line) => `${path}: ${line}`,
            ),
          );
          for (const theme of ["light", "dark"] as const) {
            await page.evaluate(
              `document.documentElement.setAttribute("data-theme", "${theme}")`,
            );
            problems.push(
              ...(await page.evaluate<string[]>(CHECK_CONTRAST)).map(
                (line) => `${path} (${theme}): ${line}`,
              ),
            );
          }
        }
        expect(problems).toEqual([]);
      }, 120_000);
    }
  },
);
