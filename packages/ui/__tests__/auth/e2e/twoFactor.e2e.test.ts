/**
 * The two-factor pages in Chrome, over a REAL better-auth with its
 * `twoFactor` plugin on SQLite (`host.ts`): a signed-in person sets up an
 * authenticator from the setup page (password, the QR code and its key, a
 * first code the test computes from that key with `node:crypto`, the
 * backup codes shown once, "Done" held until they are saved), then signs in
 * again and is asked for a code, then signs in with a backup code, and a
 * used backup code is refused in words. The prompt and the setup page are
 * then checked at 390, 768 and 1440 px in the light and the dark scheme, as
 * the core pages are. The sign-in tests each sign in as a person of their
 * own, whose authenticator the test sets up over HTTP first, and every test
 * starts signed out, so they pass in any order (`bun test --randomize`).
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH`).
 */
import type { AuthHost } from "./host";
import type { AuthView, AuthViews } from "./browser";
import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { twoFactor } from "better-auth/plugins";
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
const PASSWORD = "a-long-enough-password";

/** RFC 4648 base32, as an `otpauth://` address carries the key. */
function base32Decode(text: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of text.replaceAll(/[\s=]/g, "").toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error(`not base32: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/** An RFC 6238 code (SHA-1, 6 digits, 30 s), as an authenticator app shows it. */
function totp(key: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", Buffer.from(base32Decode(key)))
    .update(counter)
    .digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}

describe.skipIf(chromePath === undefined)(
  suiteName("the two-factor pages in Chrome"),
  () => {
    let host: AuthHost;
    let browser: AuthViews;

    beforeAll(async () => {
      host = await startAuthHost({
        auth: {
          emailAndPassword: { enabled: true },
          plugins: [twoFactor({ issuer: "Example App" })],
        },
        ui: { afterSignIn: "/after" },
      });
      await host.auth.api.signUpEmail({
        body: { name: "Jane Doe", email: EMAIL, password: PASSWORD },
      });
      browser = openViews(host.origin, "two-factor", SIZES);
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    }, 30_000);

    /** The desktop view. */
    const desk = () => browser.views[2]!;

    /** Signs `page` in as `email` with the password, from the sign-in page. */
    const signIn = async (page: AuthView, email = EMAIL) => {
      await page.open("/auth/sign-in");
      await page.fill("identifier", email);
      await page.fill("password", PASSWORD);
      await page.press("Sign in");
    };

    /** Calls better-auth over HTTP with `cookie`; `T` is what its answer holds. */
    const call = async <T = unknown>(
      cookie: string,
      path: string,
      body: unknown,
    ) => {
      const response = await fetch(`${host.origin}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: host.origin,
          cookie,
        },
        body: JSON.stringify(body),
      });
      const cookies = response.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .join("; ");
      return {
        status: response.status,
        body: (await response.json()) as T,
        cookies,
      };
    };

    /**
     * Signs up `email` and turns its authenticator on over HTTP, as the setup
     * page does: its key and its backup codes.
     */
    const personWithAuthenticator = async (email: string) => {
      await host.auth.api.signUpEmail({
        body: { name: "Ada Two", email, password: PASSWORD },
      });
      const signedIn = await call("", "/sign-in/email", {
        email,
        password: PASSWORD,
      });
      expect(signedIn.status).toBe(200);
      const enabled = await call<{ totpURI: string; backupCodes: string[] }>(
        signedIn.cookies,
        "/two-factor/enable",
        { password: PASSWORD },
      );
      expect(enabled.status).toBe(200);
      const key = new URL(enabled.body.totpURI).searchParams.get("secret")!;
      const verified = await call(signedIn.cookies, "/two-factor/verify-totp", {
        code: totp(key),
      });
      expect(verified.status).toBe(200);
      return { key, backupCodes: enabled.body.backupCodes };
    };

    it("sets up an authenticator: password, QR code and key, first code, backup codes saved", async () => {
      const page = desk();
      await ensureSignedOut(page);
      await signIn(page);
      await page.waitForText("Landed at /after");
      await page.open("/auth/account/two-factor");
      await page.press("Set up an authenticator app");
      await page.fill("password", PASSWORD);
      await page.press("Continue");
      await page.waitFor(".qr-code path");
      expect(
        await page.evaluate<string>(
          `document.querySelector(".qr-code").getAttribute("aria-label")`,
        ),
      ).toBe("QR code for your authenticator app");
      const key = (
        await page.evaluate<string>(
          `document.querySelector(".auth-secret").textContent`,
        )
      ).replaceAll(" ", "");
      expect(key).toMatch(/^[A-Z2-7]{16,}$/);
      await page.fill("code", totp(key));
      await page.waitForText("Save your backup codes");
      const backupCodes = await page.evaluate<string[]>(
        `[...document.querySelectorAll(".auth-codes li")].map((li) => li.textContent)`,
      );
      expect(backupCodes.length).toBe(10);
      expect(backupCodes[0]).toMatch(/^[\da-z]{5}-[\da-z]{5}$/i);
      // "Done" waits for the person to say they saved them.
      expect(
        await page.evaluate<boolean>(
          `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Done").disabled`,
        ),
      ).toBe(true);
      await page.evaluate(
        `[...document.querySelectorAll("label")].find((l) => l.textContent.includes("I've saved these codes")).click()`,
      );
      await page.press("Done");
      await page.waitForText("Landed at /after");
    }, 60_000);

    it("asks for the authenticator's code at the next sign-in, then goes on", async () => {
      const page = desk();
      const { key } = await personWithAuthenticator("ada@example.com");
      await ensureSignedOut(page);
      await signIn(page, "ada@example.com");
      await page.waitForText(
        "Enter the 6-digit code from your authenticator app.",
      );
      expect(await page.where()).toStartWith("/auth/two-factor?methods=totp");
      await page.fill("code", totp(key));
      await page.waitForText("Landed at /after");
    }, 60_000);

    it("signs in with a backup code, and refuses it a second time in words", async () => {
      const page = desk();
      const { backupCodes } = await personWithAuthenticator("ola@example.com");
      await ensureSignedOut(page);
      await signIn(page, "ola@example.com");
      await page.waitForText(
        "Enter the 6-digit code from your authenticator app.",
      );
      await page.press("Use a backup code");
      await page.fill("code", backupCodes[0]!);
      await page.press("Confirm");
      await page.waitForText("Landed at /after");

      await ensureSignedOut(page);
      await signIn(page, "ola@example.com");
      await page.waitForText(
        "Enter the 6-digit code from your authenticator app.",
      );
      await page.press("Use a backup code");
      await page.fill("code", backupCodes[0]!);
      await page.press("Confirm");
      await page.waitForText(
        "That backup code isn't right, or it was used already.",
      );
    }, 60_000);

    for (const [index, [width]] of SIZES.entries()) {
      it(`the prompt and the setup page at ${width} px, light and dark: landmarks, names, examples, contrast, width`, async () => {
        const page = browser.views[index]!;
        await ensureSignedOut(page);
        const problems: string[] = [];
        const check = async (path: string) => {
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
        };
        await page.open("/auth/two-factor");
        await check("/auth/two-factor");
        await page.press("Use a backup code");
        await page.waitFor("[name=code][autocomplete=off]");
        await check("/auth/two-factor (backup)");
        // Signed out, the setup page asks to sign in first.
        await page.open("/auth/account/two-factor");
        await page.waitForText("Sign in to set up two-factor sign-in.");
        await check("/auth/account/two-factor (signed out)");
        expect(problems).toEqual([]);
      }, 120_000);
    }
  },
);
