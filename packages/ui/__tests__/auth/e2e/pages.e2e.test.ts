/**
 * The core password pages in Chrome, over a REAL better-auth on SQLite
 * (`host.ts`): a sign-up whose confirmation e-mail's link lands on the
 * confirmed page, a wrong password said in words, the sign-in that goes on
 * to `afterSignIn`, a reset from the e-mailed link to signing in with the
 * new password, and sign-out. Every page is then checked at 390, 768 and
 * 1440 px in the light and the dark scheme: one `main` and one `h1`, every
 * control named, every text field with an example, contrast, no sideways
 * scroll, and the card's width (edge to edge on a phone). Moving between
 * pages fades the old one out, and under `prefers-reduced-motion` does not.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH`).
 */
import type { AuthHost } from "./host";
import type { AuthViews } from "./browser";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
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

/** Every page, as a reader reaches it. */
const PAGES = [
  "/auth/sign-in",
  "/auth/sign-up",
  "/auth/forgot-password",
  "/auth/check-email?reason=reset&email=jane%40example.com",
  "/auth/reset-password?token=not-a-real-token",
  "/auth/reset-password?error=INVALID_TOKEN",
  "/auth/verify-email",
  "/auth/verify-email?error=token_expired",
  "/auth/sign-out",
  "/auth/error?error=state_mismatch",
  "/auth/nowhere",
];

/** The pages have no navigation and, without a brand, no banner: a card alone. */
const FRAMELESS = new Set(["landmark: no nav", "landmark: no banner (header)"]);

/** The person the reset test makes for itself. */
const RESET = "ola@example.com";

describe.skipIf(chromePath === undefined)(
  suiteName("the sign-in pages in Chrome"),
  () => {
    let host: AuthHost;
    let browser: AuthViews;

    beforeAll(async () => {
      host = await startAuthHost({ ui: { afterSignIn: "/after" } });
      browser = openViews(host.origin, "pages", SIZES);
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    }, 30_000);

    /** The desktop view. */
    const desk = () => browser.views[2]!;

    it("signs up, confirms the address from the e-mail, refuses a wrong password, and signs in", async () => {
      const page = desk();
      await ensureSignedOut(page);
      await page.open("/auth/sign-up");
      await page.fill("name", "Jane Doe");
      await page.fill("email", "jane@example.com");
      await page.fill("password", "a-long-enough-password");
      await page.press("Create account");
      await page.waitForText(
        "Check jane@example.com for a link to finish signing up.",
      );
      const mail = await host.nextMail("verify-email", "jane@example.com");
      await page.view.navigate(mail.url);
      await page.waitForText("Your e-mail address is confirmed.");

      await page.open("/auth/sign-in");
      await page.fill("identifier", "jane@example.com");
      await page.fill("password", "not-the-password");
      await page.press("Sign in");
      await page.waitForText(
        "That e-mail and password don't match. Try again or reset your password.",
      );
      await page.fill("password", "a-long-enough-password");
      await page.press("Sign in");
      const deadline = Date.now() + 15_000;
      while ((await page.where()) !== "/after" && Date.now() < deadline) {
        await Bun.sleep(50);
      }
      expect(await page.where()).toBe("/after");

      await ensureSignedOut(page);
    }, 60_000);

    it("resets a password from the e-mailed link, then signs in with it", async () => {
      const page = desk();
      await ensureSignedOut(page);
      // A person of this test's own, confirmed, so the sign-up test's order
      // does not matter.
      await host.auth.api.signUpEmail({
        body: {
          name: "Ola Reset",
          email: RESET,
          password: "a-long-enough-password",
        },
      });
      const context = await host.auth.$context;
      await context.internalAdapter.updateUserByEmail(RESET, {
        emailVerified: true,
      });
      await page.open("/auth/forgot-password?returnTo=%2Freports");
      await page.fill("email", RESET);
      await page.press("Send reset link");
      await page.waitForText(
        `If an account uses ${RESET}, we've sent it a link to reset the password.`,
      );
      const mail = await host.nextMail("reset-password", RESET);
      await page.view.navigate(mail.url);
      await page.waitFor("[name=password]");
      expect(await page.where()).toContain("returnTo=%2Freports");
      await page.fill("password", "a-brand-new-password");
      await page.fill("confirm", "a-brand-new-password");
      await page.press("Set new password");
      await page.waitForText(
        "Password changed. Sign in with your new password.",
      );
      await page.press("Sign in");
      await page.fill("identifier", RESET);
      await page.fill("password", "a-brand-new-password");
      await page.press("Sign in");
      const deadline = Date.now() + 15_000;
      while ((await page.where()) !== "/reports" && Date.now() < deadline) {
        await Bun.sleep(50);
      }
      expect(await page.where()).toBe("/reports");

      // Signed out again, so the page checks below see the sign-in form.
      await ensureSignedOut(page);
    }, 60_000);

    for (const [index, [width]] of SIZES.entries()) {
      it(`every page at ${width} px, light and dark: landmarks, names, examples, contrast, width, the card`, async () => {
        const page = browser.views[index]!;
        await ensureSignedOut(page);
        const problems: string[] = [];
        for (const path of PAGES) {
          await page.open(path);
          await page.evaluate(SETTLE_ANIMATIONS);
          problems.push(
            ...(await page.evaluate<string[]>(CHECK_STRUCTURE))
              .filter((line) => !FRAMELESS.has(line))
              .map((line) => `${path}: ${line}`),
          );
          problems.push(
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
          const card = await page.evaluate<{ card: number; view: number }>(
            `({ card: document.querySelector(".auth-card").getBoundingClientRect().width, view: document.documentElement.clientWidth })`,
          );
          if (width < 600 && Math.abs(card.card - card.view) > 1) {
            problems.push(
              `${path}: the card is ${card.card}px on a ${card.view}px phone (want edge to edge)`,
            );
          }
          if (width >= 600 && Math.round(card.card) !== 440) {
            problems.push(`${path}: the card is ${card.card}px (want 440)`);
          }
        }
        expect(problems).toEqual([]);
      }, 120_000);
    }

    for (const reduced of [false, true]) {
      it(`moving between pages ${reduced ? "cuts, under reduced motion" : "fades the old page out"}`, async () => {
        const page = desk();
        await ensureSignedOut(page);
        await page.open("/auth/sign-in");
        await page.motion(reduced);
        await page.evaluate(`(() => {
          window.__left = false;
          new MutationObserver((records) => {
            for (const record of records) {
              for (const node of record.addedNodes) {
                if (node.nodeType === 1 && node.hasAttribute("data-leave")) window.__left = true;
              }
            }
          }).observe(document.body, { childList: true, subtree: true });
        })()`);
        await page.press("Forgot password?");
        await page.waitForText("Reset your password");
        await Bun.sleep(400);
        expect(await page.evaluate<boolean>("window.__left")).toBe(!reduced);
        expect(
          await page.evaluate<number>(
            `document.querySelectorAll("[data-leave]").length`,
          ),
        ).toBe(0);
        await page.motion(false);
      }, 30_000);
    }
  },
);
