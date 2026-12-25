/**
 * The account pages in Chrome, over a REAL better-auth with its
 * `organization` and `passkey` plugins on SQLite (`host.ts`, at
 * `localhost`, since a passkey's relying party cannot be an IP address):
 * the profile's name saved; a passkey added through Chrome's virtual
 * authenticator, renamed and removed; the devices signed in listed and every
 * other one signed out (that session no longer reads); an invitation from
 * another member accepted and the organisation made active; the password
 * changed, after which only the new one signs in. Each test sets up the
 * state it reads (signed in, an invitation of its own, the password put
 * back), so they pass in any order (`bun test --randomize`). Every account page is then
 * checked at 390, 768 and 1440 px in the light and the dark scheme (one
 * `main` and one `h1`, every control named, every text field with an
 * example, contrast, no sideways scroll), and moving between them fades the
 * old page out, and under `prefers-reduced-motion` does not, as the rename
 * form's entrance does not.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH`).
 */
import type { AuthHost } from "./host";
import type { AuthView, AuthViews } from "./browser";
import { passkey } from "@better-auth/passkey";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { organization } from "better-auth/plugins";
import {
  CHECK_CONTRAST,
  CHECK_STRUCTURE,
  CHECK_WIDTH,
  SETTLE_ANIMATIONS,
} from "../../security/e2e/a11yChecks";
import { suiteName } from "../../security/e2e/harness";
import { chromePath, openViews } from "./browser";
import { startAuthHost } from "./host";

/** The sizes every page is checked at: phone, tablet, desktop. */
const SIZES = [
  [390, 844],
  [768, 1024],
  [1440, 900],
] as const;

/** Without a brand the pages have no banner: the card and its section menu. */
const FRAMELESS = new Set(["landmark: no banner (header)"]);

/** The invitation page is a card of its own, outside the account's section menu. */
const CARD_ONLY = new Set([...FRAMELESS, "landmark: no nav"]);

/** The person the test signs in as, and the member who invites her. */
const EMAIL = "jane@example.com";
const OWNER = "olu@example.com";
const PASSWORD = "a-long-enough-password";

describe.skipIf(chromePath === undefined)(
  suiteName("the account pages in Chrome"),
  () => {
    let host: AuthHost;
    let browser: AuthViews;
    /** An invitation Jane accepted while the suite set up: its page says it can't be used. */
    let usedInvitationId = "";
    /** Olu's cookie, to invite Jane again. */
    let ownerCookie = "";

    /** Signs in over HTTP, as another device would, and returns its cookie. */
    const signInOverHttp = async (email: string, secret: string) => {
      const response = await fetch(`${host.origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: host.origin },
        body: JSON.stringify({ email, password: secret }),
      });
      return {
        status: response.status,
        cookie: response.headers
          .getSetCookie()
          .map((line) => line.split(";")[0])
          .join("; "),
      };
    };

    /** Calls better-auth over HTTP with `cookie`; `T` is what its answer holds. */
    const call = async <T = unknown>(
      cookie: string,
      path: string,
      body?: unknown,
    ) => {
      const response = await fetch(`${host.origin}/api/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "content-type": "application/json",
          origin: host.origin,
          cookie,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as T };
    };

    beforeAll(async () => {
      host = await startAuthHost({
        hostname: "localhost",
        auth: { emailAndPassword: { enabled: true } },
        plugins: () => [
          organization(),
          passkey({ rpID: "localhost", rpName: "Example App" }),
        ],
        ui: { afterSignIn: "/after" },
      });
      for (const [name, email] of [
        ["Jane Doe", EMAIL],
        ["Olu Owner", OWNER],
      ] as const) {
        await host.auth.api.signUpEmail({
          body: { name, email, password: PASSWORD },
        });
      }
      // better-auth shows invitations only to a confirmed address.
      const context = await host.auth.$context;
      await context.internalAdapter.updateUserByEmail(EMAIL, {
        emailVerified: true,
      });
      // Olu's organisation invites Jane, and she accepts, so the account
      // pages show a membership and a used invitation whichever test runs.
      const owner = await signInOverHttp(OWNER, PASSWORD);
      ownerCookie = owner.cookie;
      const made = await call<{ id: string }>(
        owner.cookie,
        "/organization/create",
        {
          name: "Acme Ltd",
          slug: "acme",
        },
      );
      expect(made.status).toBe(200);
      const invited = await call<{ id: string }>(
        owner.cookie,
        "/organization/invite-member",
        { email: EMAIL, role: "member", organizationId: made.body.id },
      );
      expect(invited.status).toBe(200);
      usedInvitationId = invited.body.id;
      const jane = await signInOverHttp(EMAIL, PASSWORD);
      expect(
        (
          await call(jane.cookie, "/organization/accept-invitation", {
            invitationId: usedInvitationId,
          })
        ).status,
      ).toBe(200);
      browser = openViews(host.origin, "account", SIZES);
    }, 120_000);

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    }, 30_000);

    /** The desktop view. */
    const desk = () => browser.views[2]!;

    /** Signs `page` in with the password, from the sign-in page. */
    const signIn = async (page: AuthView) => {
      await page.open("/auth/sign-in");
      await page.fill("identifier", EMAIL);
      await page.fill("password", PASSWORD);
      await page.press("Sign in");
      await page.waitForText("Landed at /after");
    };

    /** Signs `page` in unless it is already (the views may share Chrome's cookies). */
    const ensureSignedIn = async (page: AuthView) => {
      await page.open("/auth/account");
      await page.waitFor("[name=name], .auth-submit");
      const signedIn = await page.evaluate<boolean>(
        `document.querySelector("[name=name]") !== null`,
      );
      if (!signedIn) await signIn(page);
    };

    it("saves the profile's name", async () => {
      const page = desk();
      await ensureSignedIn(page);
      await page.open("/auth/account", "[name=name]");
      await page.fill("name", "Jane Q. Doe");
      await page.press("Save changes");
      await page.waitForText("Your profile is saved.");
      // Read again, the page shows the saved name.
      await page.open("/auth/account", "[name=name]");
      expect(
        await page.evaluate<string>(
          `document.querySelector("[name=name]").value`,
        ),
      ).toBe("Jane Q. Doe");
    }, 60_000);

    it("adds a passkey through the browser's prompt, renames it and removes it", async () => {
      const page = desk();
      await ensureSignedIn(page);
      await page.view.cdp("WebAuthn.enable", {});
      await page.view.cdp("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      await page.open("/auth/account/security");
      await page.waitForText("No passkeys yet");
      await page.press("Add a passkey");
      await page.waitForText("Your passkey is added.");

      // The rename form fades in where the row stood; under reduced motion it does not.
      const entrance = `getComputedStyle(document.querySelector(".auth-session-edit")).animationName`;
      await page.press("Rename");
      await page.waitFor("[name=passkeyName]");
      expect(await page.evaluate<string>(entrance)).toBe("auth-edit-in");
      await page.press("Cancel");
      await page.motion(true);
      await page.press("Rename");
      await page.waitFor("[name=passkeyName]");
      expect(await page.evaluate<string>(entrance)).toBe("none");
      await page.motion(false);
      // A blank name is refused beside the field.
      await page.fill("passkeyName", "");
      await page.press("Save name");
      await page.waitForText("Enter a name for the passkey.");
      await page.fill("passkeyName", "Work laptop");
      await page.press("Save name");
      await page.waitForText("The passkey is now called Work laptop.");
      await page.waitFor(`[aria-label="Remove Work laptop"]`);

      await page.press("Remove");
      await page.waitForText("Work laptop is removed.");
      await page.waitForText("No passkeys yet");
    }, 60_000);

    it("lists the devices signed in and signs every other one out", async () => {
      const page = desk();
      await ensureSignedIn(page);
      const other = await signInOverHttp(EMAIL, PASSWORD);
      expect(other.status).toBe(200);
      await page.open("/auth/account/sessions");
      await page.waitForText("This device");
      // This browser, the other device, and the session sign-up opened.
      expect(
        await page.evaluate<number>(
          `document.querySelectorAll(".auth-sessions > li").length`,
        ),
      ).toBeGreaterThanOrEqual(2);
      await page.press("Sign out all other devices");
      await page.waitForText("Every other device is signed out.");
      await page.waitForText("Only this device is signed in");
      expect((await call(other.cookie, "/get-session")).body).toBeNull();
    }, 60_000);

    it("accepts an invitation, then makes its organisation the active one", async () => {
      const page = desk();
      await ensureSignedIn(page);
      // An organisation and an invitation of this test's own.
      const made = await call<{ id: string }>(
        ownerCookie,
        "/organization/create",
        { name: "Globex Ltd", slug: "globex" },
      );
      expect(made.status).toBe(200);
      const invited = await call<{ id: string }>(
        ownerCookie,
        "/organization/invite-member",
        { email: EMAIL, role: "member", organizationId: made.body.id },
      );
      expect(invited.status).toBe(200);
      await page.open("/auth/account/organizations");
      await page.waitForText("Globex Ltd invites you as member.");
      await page.press("Accept");
      await page.waitForText("You've joined Globex Ltd.");
      await page.press("Switch to Globex Ltd");
      await page.waitForText("Globex Ltd is now active.");
      // The invitation's own page now says it can't be used again.
      await page.open(`/auth/accept-invitation/${invited.body.id}`);
      await page.waitForText("This invitation can't be used");
    }, 60_000);

    it("changes the password, after which only the new one signs in", async () => {
      const page = desk();
      await ensureSignedIn(page);
      const changed = "an-even-longer-password";
      await page.open("/auth/account/security", "[name=currentPassword]");
      await page.fill("currentPassword", PASSWORD);
      await page.fill("newPassword", changed);
      await page.press("Change password");
      await page.waitForText("Your password is changed.");
      expect((await signInOverHttp(EMAIL, PASSWORD)).status).toBe(401);
      const signedIn = await signInOverHttp(EMAIL, changed);
      expect(signedIn.status).toBe(200);
      // Put the password back, so a test after this one signs in as before.
      expect(
        (
          await call(signedIn.cookie, "/change-password", {
            currentPassword: changed,
            newPassword: PASSWORD,
          })
        ).status,
      ).toBe(200);
    }, 60_000);

    for (const [index, [width]] of SIZES.entries()) {
      it(`every account page at ${width} px, light and dark: landmarks, names, examples, contrast, width`, async () => {
        const page = browser.views[index]!;
        await ensureSignedIn(page);
        const problems: string[] = [];
        const check = async (path: string, allowed = FRAMELESS) => {
          await page.evaluate(SETTLE_ANIMATIONS);
          problems.push(
            ...(await page.evaluate<string[]>(CHECK_STRUCTURE))
              .filter((line) => !allowed.has(line))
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
        await page.open("/auth/account", "[name=name]");
        await check("/auth/account");
        await page.open("/auth/account/security", "[name=currentPassword]");
        await page.waitForText("No passkeys yet");
        await check("/auth/account/security");
        await page.open("/auth/account/sessions");
        await page.waitForText("This device");
        await check("/auth/account/sessions");
        // On a phone each device is a card the width of the page.
        if (width < 600) {
          const fit = await page.evaluate<boolean>(
            `[...document.querySelectorAll(".auth-sessions > li")].every((li) => li.getBoundingClientRect().right <= document.documentElement.clientWidth)`,
          );
          if (!fit) problems.push("sessions: a device card runs off a phone");
        }
        await page.open("/auth/account/organizations");
        await page.waitForText("Acme Ltd");
        await check("/auth/account/organizations");
        await page.open(`/auth/accept-invitation/${usedInvitationId}`);
        await page.waitForText("This invitation can't be used");
        await check("/auth/accept-invitation/:id", CARD_ONLY);
        expect(problems).toEqual([]);
      }, 120_000);
    }

    for (const reduced of [false, true]) {
      it(`moving between account pages ${reduced ? "cuts, under reduced motion" : "fades the old page out"}`, async () => {
        const page = desk();
        await ensureSignedIn(page);
        await page.open("/auth/account", "[name=name]");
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
        await page.press("Sessions");
        await page.waitForText("This device");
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
