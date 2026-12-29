/**
 * End-to-end, the served sign-in pages' and docs viewer's `encryption` in
 * headless Chrome (`Bun.WebView`), on the host of `encryptedHost.ts`:
 *
 * - **The sign-in pages with `encryption`**, over a real better-auth behind
 *   `encryptedRoute()`: a person signs up, saves their profile, opens their
 *   sessions, sets up an authenticator (password, key, first code, backup
 *   codes), signs out, and signs in again with the password and the
 *   authenticator's code. Every request better-auth was sent carried an
 *   encrypted message, and every answer left encrypted: the password is in
 *   no request body as it arrived, and the e-mail address, the
 *   authenticator's key and the backup codes are in no answer as it left.
 * - **Negative control, the same pages without it**: the password crosses
 *   the wire in plain text, and the encrypted route refuses it with `415`.
 * - **The docs viewer with `encryption`**, over a ledger API whose document
 *   marks its sealed operations (`x-bunnery-encryption`): the document
 *   loads from its URL encrypted; trying a marked operation sends it
 *   encrypted and opens its answer, and trying an unmarked one sends it
 *   plain, as its route expects, and shows the answer. From a thunk, the
 *   document comes plain from the viewer's own route. Negative controls:
 *   with the marks taken out of the document, the sealed operation is sent
 *   plain and refused; without `encryption`, the document's request is
 *   plain, refused, and nothing shows.
 * - No CSP violation on any of these pages.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { AuthView, AuthViews } from "../../auth/e2e/browser";
import type { EncryptedHost, SeenRequest, WireExchange } from "./encryptedHost";
import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { openViews } from "../../auth/e2e/browser";
import { chromePath } from "../../security/e2e/harness";
import { MARKER, startEncryptedHost } from "./encryptedHost";

/** Each Chrome case's deadline: a case walks several pages. */
const CHROME_TEST_TIMEOUT = 120_000;

/** The media type of an encrypted body. */
const MEDIA_TYPE = "application/vnd.bunnery.encrypted";

/** The password the tests type: it must cross the wire only encrypted. */
const PASSWORD = "marker-password-5c1e9a-not-real";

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
  const offset = mac[mac.length - 1] & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}

/** Whether a request carries an encrypted message. */
function sealed(request: SeenRequest | WireExchange): boolean {
  return request.type === MEDIA_TYPE || request.sealedHeader;
}

describe.skipIf(chromePath === undefined)(
  `the served sign-in pages' and docs viewer's encryption, in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let host: EncryptedHost;
    let browser: AuthViews;
    /** The one view, at a desktop size. */
    const page = (): AuthView => browser.views[0];

    beforeAll(async () => {
      host = await startEncryptedHost();
      // Warm the bundles before the browser asks.
      for (const path of ["/served/auth/sign-in", "/served/docs/"]) {
        expect((await fetch(`${host.origin}${path}`)).status).toBe(200);
      }
      browser = openViews(host.origin, "encrypted-served", [[1280, 900]]);
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    }, 30_000);

    /** Starts watching for CSP violations on the page now open. */
    const watchCsp = () =>
      page().evaluate(
        `document.addEventListener("securitypolicyviolation", (e) => (window.__violations ??= []).push(e.violatedDirective + " " + e.blockedURI))`,
      );
    /** The CSP violations the page saw since {@link watchCsp}. */
    const cspViolations = () =>
      page().evaluate<string[]>("window.__violations ?? []");

    /** Waits until the page's path is `path`. */
    const landsOn = async (path: string) => {
      const deadline = Date.now() + 15_000;
      while ((await page().where()) !== path && Date.now() < deadline)
        await Bun.sleep(50);
      expect(await page().where()).toBe(path);
    };

    /** Waits for every recorded answer to be read. */
    const settled = async (wire: WireExchange[]) => {
      const deadline = Date.now() + 5000;
      while (
        wire.some((entry) => entry.reply === null) &&
        Date.now() < deadline
      )
        await Bun.sleep(20);
      return wire;
    };

    it(
      "the sign-in pages with encryption: sign-up, profile, sessions, an authenticator, sign-out and a two-factor sign-in, all encrypted both ways",
      async () => {
        const email = `ada-${crypto.randomUUID().slice(0, 8)}@example.com`;
        const first = host.authWire.length;
        const view = page();

        await view.open("/served/auth/sign-up");
        await watchCsp();
        await view.fill("name", "Ada Lovelace");
        await view.fill("email", email);
        await view.fill("password", PASSWORD);
        await view.press("Create account");
        await landsOn("/landed");

        await view.open("/served/auth/account", "[name=name]");
        await watchCsp();
        await view.fill("name", "Ada K. Lovelace");
        await view.press("Save changes");
        await view.waitForText("Your profile is saved.");
        await view.open("/served/auth/account/sessions");
        await view.waitForText("This device");

        await view.open("/served/auth/account/two-factor");
        await watchCsp();
        await view.press("Set up an authenticator app");
        await view.fill("password", PASSWORD);
        await view.press("Continue");
        await view.waitFor(".qr-code path");
        const key = (
          await view.evaluate<string>(
            `document.querySelector(".auth-secret").textContent`,
          )
        ).replaceAll(" ", "");
        expect(key).toMatch(/^[A-Z2-7]{16,}$/);
        await view.fill("code", totp(key));
        await view.waitForText("Save your backup codes");
        const backupCodes = await view.evaluate<string[]>(
          `[...document.querySelectorAll(".auth-codes li")].map((li) => li.textContent)`,
        );
        expect(backupCodes.length).toBe(10);
        await view.evaluate(
          `[...document.querySelectorAll("label")].find((l) => l.textContent.includes("I've saved these codes")).click()`,
        );
        expect(await cspViolations()).toEqual([]);
        await view.press("Done");
        await landsOn("/landed");

        await view.open("/served/auth/sign-out", ".auth-submit");
        await view.press("Sign out");
        await view.waitForText("You're signed out.");

        await view.open("/served/auth/sign-in");
        await watchCsp();
        await view.fill("identifier", email);
        await view.fill("password", PASSWORD);
        await view.press("Sign in");
        await view.waitForText(
          "Enter the 6-digit code from your authenticator app.",
        );
        await view.fill("code", totp(key));
        await landsOn("/landed");

        const wire = await settled(host.authWire.slice(first));
        const paths = new Set(
          wire.map((entry) => new URL(entry.url, host.origin).pathname),
        );
        // Each page's calls reached better-auth.
        for (const path of [
          "/api/auth/sign-up/email",
          "/api/auth/update-user",
          "/api/auth/list-sessions",
          "/api/auth/two-factor/enable",
          "/api/auth/two-factor/verify-totp",
          "/api/auth/sign-out",
          "/api/auth/sign-in/email",
        ])
          expect({ path, sent: paths.has(path) }).toEqual({ path, sent: true });
        for (const entry of wire) {
          const where = `${entry.method} ${entry.url}`;
          expect({ where, sealed: sealed(entry) }).toEqual({
            where,
            sealed: true,
          });
          expect({ where, status: entry.status }).toEqual({
            where,
            status: 200,
          });
          expect({ where, replyType: entry.replyType }).toEqual({
            where,
            replyType: MEDIA_TYPE,
          });
          // Nothing secret readable on the wire, either way.
          expect({ where, body: entry.body.includes(PASSWORD) }).toEqual({
            where,
            body: false,
          });
          for (const secret of [email, key, ...backupCodes])
            expect({ where, reply: entry.reply!.includes(secret) }).toEqual({
              where,
              reply: false,
            });
        }
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "negative control, the same pages without encryption: the password crosses in plain text, and the encrypted route refuses it",
      async () => {
        const first = host.authWire.length;
        const view = page();
        await view.open("/ui/auth/sign-in");
        await view.fill("identifier", "grace@example.com");
        await view.fill("password", PASSWORD);
        await view.press("Sign in");
        const deadline = Date.now() + 15_000;
        while (
          !host.authWire
            .slice(first)
            .some((entry) => entry.url.endsWith("/sign-in/email")) &&
          Date.now() < deadline
        )
          await Bun.sleep(50);
        const wire = await settled(host.authWire.slice(first));
        const signIn = wire.find((entry) =>
          entry.url.endsWith("/sign-in/email"),
        );
        expect(signIn).toBeDefined();
        expect(sealed(signIn!)).toBe(false);
        expect(signIn!.body).toContain(PASSWORD);
        expect(signIn!.status).toBe(415);
        expect(await view.where()).toBe("/ui/auth/sign-in");
      },
      CHROME_TEST_TIMEOUT,
    );

    /** The requests the ledger was sent since `first`, without their queries. */
    const ledgerSeen = (first: number) =>
      host.seen
        .slice(first)
        .filter((request) => request.url.startsWith("/ledger/"))
        .map((request) => ({
          ...request,
          url: request.url.split("?")[0],
        }));

    /** Opens the operation `id` at `base` and sends it from the try-it panel. */
    const tryOperation = async (base: string, id: string) => {
      const view = page();
      await view.open(`${base}/http/${id}`, '[data-testid="tryit"]');
      await watchCsp();
      await view.evaluate(
        `document.querySelector('[data-testid="tryit"] button[type=submit]').click()`,
      );
      await view.waitFor('[data-testid="tryit-status"]');
    };

    /** The try-it answer's status, as the panel shows it. */
    const shownStatus = () =>
      page().evaluate<string>(
        `document.querySelector('[data-testid="tryit-status"]').textContent`,
      );

    /** Whether the try-it answer, every level of it opened, shows `text`: only an opened answer holds it. */
    const answerShows = (text: string) =>
      page().evaluate<boolean>(`new Promise((resolve) => {
        const deadline = Date.now() + 15000;
        const check = () => {
          const result = document.querySelector('[data-testid="tryit-result"]');
          for (const toggle of result?.querySelectorAll('[aria-expanded="false"]') ?? []) toggle.click();
          if (result?.textContent.includes(${JSON.stringify(text)})) return resolve(true);
          if (Date.now() > deadline) return resolve(false);
          setTimeout(check, 50);
        };
        check();
      })`);

    it(
      "the docs viewer with encryption: the document from its URL and a marked operation's try-it encrypted, the answer opened",
      async () => {
        const first = host.seen.length;
        await tryOperation("/served/docs", "getSealedEntries");
        expect(await shownStatus()).toContain("200");
        expect(await answerShows(MARKER)).toBe(true);
        const seen = ledgerSeen(first);
        expect(seen.map((request) => request.url)).toEqual([
          "/ledger/sealed/openapi.json",
          "/ledger/sealed/entries",
        ]);
        for (const request of seen) expect(sealed(request)).toBe(true);
        expect(await cspViolations()).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "the docs viewer with encryption: an unmarked operation's try-it is sent plain, and answered",
      async () => {
        const first = host.seen.length;
        await tryOperation("/served/docs", "getPlainEntries");
        expect(await shownStatus()).toContain("200");
        expect(await answerShows(MARKER)).toBe(true);
        const tried = ledgerSeen(first).filter(
          (request) => request.url === "/ledger/plain/entries",
        );
        expect(tried).toHaveLength(1);
        expect(sealed(tried[0])).toBe(false);
        expect(await cspViolations()).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "the docs viewer with encryption and a thunk: the document from its own route, plain; the marked try-it encrypted",
      async () => {
        const first = host.seen.length;
        await tryOperation("/served-thunk/docs", "getSealedEntries");
        expect(await answerShows(MARKER)).toBe(true);
        const seen = ledgerSeen(first);
        // The document never reached the ledger: the viewer's router served it.
        expect(seen.map((request) => request.url)).toEqual([
          "/ledger/sealed/entries",
        ]);
        expect(sealed(seen[0])).toBe(true);
        expect(await cspViolations()).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "negative control, the marks taken out of the document: the sealed operation's try-it goes plain and is refused",
      async () => {
        const first = host.seen.length;
        await tryOperation("/served-unmarked/docs", "getSealedEntries");
        expect(await shownStatus()).toContain("415");
        const seen = ledgerSeen(first);
        expect(seen.map((request) => request.url)).toEqual([
          "/ledger/sealed/entries",
        ]);
        expect(sealed(seen[0])).toBe(false);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "negative control, the docs viewer without encryption: the document's request is plain, refused, and nothing shows",
      async () => {
        const first = host.seen.length;
        await page().view.navigate(
          `${host.origin}/ui/docs/http/getSealedEntries`,
        );
        const deadline = Date.now() + 15_000;
        while (ledgerSeen(first).length === 0 && Date.now() < deadline)
          await Bun.sleep(50);
        await Bun.sleep(500);
        const seen = ledgerSeen(first);
        expect(seen.length).toBeGreaterThan(0);
        for (const request of seen) expect(sealed(request)).toBe(false);
        expect(
          await page().evaluate<boolean>(
            `document.querySelector('[data-testid="tryit"]') === null`,
          ),
        ).toBe(true);
      },
      CHROME_TEST_TIMEOUT,
    );
  },
);
