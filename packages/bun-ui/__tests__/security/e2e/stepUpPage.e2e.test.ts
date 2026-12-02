/**
 * End-to-end, the step-up page (#937): the REAL security app in headless
 * Chrome, its step-up page at `/security/step-up` over a FAKE step-up
 * handler (`fakeStepUp.ts`, the HTTP contract answered in the test, no
 * better-auth), beside a real `createSecurityApi()` whose challenge is that
 * page (`startHost(…, { challenge: "ui" })`).
 *
 * - Loaded on its own: no frame, no `/meta`, no live stream, no CSP
 *   violation; it reads who is signed in from the handler.
 * - Opened by a window: a wrong password is said so; the password and the
 *   code confirm; the opener is told `{ type: "bun-security:step-up",
 *   ok: true }` from the page's origin, and the page closes.
 * - From a guarded change: the app opens the page, it is confirmed there,
 *   and the change goes through; with no session, the page tells the app
 *   `ok: false` and the app's notice says the confirmation was refused.
 *
 * The popup is driven from the window that opened it (same origin, so its
 * document is reachable): `Bun.WebView` drives one page.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { Host } from "./harness";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { FAKE_CODE, FAKE_PASSWORD } from "./fakeStepUp";
import { chromePath, DIALOG, startHost, suiteName } from "./harness";

/** Page-side, in the opener: the popup's document, once it shows `selector`. */
function popupHas(selector: string): string {
  return `(() => {
    const popup = window.__popup;
    if (!popup || popup.closed) return false;
    try {
      return !!popup.document.querySelector(${JSON.stringify(selector)});
    } catch {
      return false;
    }
  })()`;
}

/** Page-side, in the opener: types `value` into the popup's `selector`, as React sees typing. */
function popupFill(selector: string, value: string): string {
  return `(() => {
    const popup = window.__popup;
    const input = popup.document.querySelector(${JSON.stringify(selector)});
    const set = Object.getOwnPropertyDescriptor(popup.HTMLInputElement.prototype, "value").set;
    set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new popup.Event("input", { bubbles: true }));
  })()`;
}

/** Page-side, in the opener: clicks the popup's button named `name`. */
function popupClick(name: string): string {
  return `(() => {
    const button = [...window.__popup.document.querySelectorAll("button")]
      .find((el) => el.textContent.trim() === ${JSON.stringify(name)});
    button.click();
  })()`;
}

/** Page-side, in the opener: the popup's message text, or `""`. */
const POPUP_MESSAGE = `(() => {
  try {
    return window.__popup.document.querySelector('[data-testid="step-up-message"]')?.textContent ?? "";
  } catch {
    return "";
  }
})()`;

describe.skipIf(chromePath === undefined)(
  suiteName("security UI step-up page in Chrome"),
  () => {
    let host: Host;

    beforeAll(async () => {
      host = await startHost("step-up-page", { challenge: "ui" });
    }, 120_000);

    afterAll(async () => {
      await host?.close();
    }, 30_000);

    /** Waits until `script` is true in the page, or fails naming `what`. */
    async function until(what: string, script: string, ms = 15_000) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (await host.evaluate<boolean>(script).catch(() => false)) return;
        await Bun.sleep(50);
      }
      throw new Error(
        `${what}: not within ${ms} ms\nconsole:\n${host.console.slice(-20).join("\n")}`,
      );
    }

    /** Confirms in the open popup: the password, then the code. */
    async function confirmInPopup(): Promise<void> {
      await until(
        "the popup asks for the password",
        popupHas('[data-testid="step-up-password"]'),
      );
      await host.evaluate(
        popupFill('[data-testid="step-up-password"]', FAKE_PASSWORD),
      );
      await host.evaluate(popupClick("Continue"));
      await until(
        "the popup asks for the code",
        popupHas('[data-testid="step-up-code"]'),
      );
      await host.evaluate(popupFill('[data-testid="step-up-code"]', FAKE_CODE));
      await host.evaluate(popupClick("Confirm"));
    }

    it("loaded on its own: no frame, no /meta, no live stream, no CSP violation", async () => {
      host.stepUpHandler.calls.length = 0;
      await host.open("/step-up", '[data-testid="step-up-password"]');
      expect(await host.evaluate<string>("document.title")).toBe(
        "Confirm it's you · Security e2e",
      );
      expect(
        await host.evaluate<string>(
          `document.querySelector('[data-testid="step-up-user"]').textContent`,
        ),
      ).toBe("Signed in as alice@example.test.");
      expect(
        await host.evaluate<number>(
          `document.querySelectorAll(".app-nav, .app-header, nav, header").length`,
        ),
      ).toBe(0);
      // Nothing of the app's API: no /meta, no live stream.
      const apiReads = await host.evaluate<string[]>(
        `performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname).filter((p) => p.startsWith("/sec-api"))`,
      );
      expect(apiReads).toEqual([]);
      expect(host.stepUpHandler.calls).toContain("GET /state");
      const violations = await host.evaluate<
        string[]
      >(`new Promise((resolve) => {
        const seen = [];
        const observer = new ReportingObserver((reports) => { for (const r of reports) seen.push(r.body.effectiveDirective); }, { types: ["csp-violation"], buffered: true });
        observer.observe();
        setTimeout(() => { seen.push(...observer.takeRecords().map((r) => r.body.effectiveDirective)); observer.disconnect(); resolve(seen); }, 100);
      })`);
      expect(violations).toEqual([]);
    }, 60_000);

    it("opened by a window: confirms, tells the opener from its own origin, and closes", async () => {
      host.stepUpHandler.calls.length = 0;
      await host.view().navigate(`${host.origin}/blank`);
      // A real click opens it: Chrome blocks a popup without a user gesture.
      await host.evaluate(`(() => {
        window.__got = [];
        addEventListener("message", (event) => window.__got.push({ origin: event.origin, data: event.data }));
        const button = document.createElement("button");
        button.textContent = "Open";
        button.addEventListener("click", () => {
          window.__popup = window.open("/security/step-up", "e2e-step-up", "popup,width=480,height=640");
        });
        document.body.append(button);
      })()`);
      await host.clickButton("Open");
      await until(
        "the popup asks for the password",
        popupHas('[data-testid="step-up-password"]'),
      );
      // A wrong password first: said so, asked again.
      await host.evaluate(
        popupFill('[data-testid="step-up-password"]', "not it"),
      );
      await host.evaluate(popupClick("Continue"));
      await until(
        "the wrong password is said so",
        `${POPUP_MESSAGE} === "That password isn't right. Try again."`,
      );
      await confirmInPopup();
      await until(
        "the opener is told and the popup closes",
        "window.__got.length === 1 && window.__popup.closed",
      );
      expect(
        await host.evaluate<{ origin: string; data: unknown }[]>(
          "window.__got",
        ),
      ).toEqual([
        {
          origin: host.origin,
          data: { type: "bun-security:step-up", ok: true },
        },
      ]);
      expect(host.stepUpHandler.calls).toEqual([
        "GET /state",
        "POST /password",
        "POST /password",
        "POST /totp",
      ]);
      // The handler's confirmation is the browser's now; spent here, so the
      // next test's change is challenged afresh.
      expect(
        await host.evaluate<boolean>(`document.cookie.includes("stepped=")`),
      ).toBe(true);
      await host.evaluate(`document.cookie = "stepped=; Max-Age=0; Path=/"`);
    }, 60_000);

    /** Adds a list entry to the draft and opens its publish dialog. */
    async function draftAndPublish(ip: string): Promise<void> {
      await host.open("/lists/new?scope=global", '[data-testid="lists-new"]');
      await host.fill('[data-testid="lists-new-value"]', ip);
      await host.pick('[data-testid="lists-new-action"]', "block");
      await host.fill('[data-testid="lists-new-reason"]', "scanner");
      await host.click('[data-testid="lists-new-submit"]');
      await host.clickButton("Add to the draft", DIALOG);
      await host.waitFor('[data-testid="lists-new-saved"]');
      await host.open("/lists?scope=global", '[data-testid="lists-publish"]');
      await host.click('[data-testid="lists-publish"]');
      await host.clickButton("Publish", DIALOG);
      // The app opened its step-up window: take a handle on it by name.
      await until(
        "the app opens the step-up page",
        `(() => {
          const popup = window.open("", "bun-security-step-up");
          if (!popup || popup.location.pathname !== "/security/step-up") return false;
          window.__popup = popup;
          return true;
        })()`,
      );
    }

    it("from a guarded change: confirmed in the page, the change goes through", async () => {
      const before = host.stepUps();
      await draftAndPublish("203.0.113.91");
      await confirmInPopup();
      await host.waitFor("body", "Published version");
      expect(host.stepUps()).toBe(before + 1);
    }, 90_000);

    it("with no session in this browser: the page tells the app ok: false, and the app says it was refused", async () => {
      host.stepUpHandler.signedIn = false;
      try {
        const before = host.stepUps();
        await draftAndPublish("203.0.113.92");
        await until(
          "the page says there is no session",
          `${POPUP_MESSAGE}.startsWith("You're no longer signed in in this browser.")`,
        );
        await host.waitFor(
          '[data-testid="step-up-notice"][data-phase="refused"]',
        );
        expect(host.stepUps()).toBe(before);
        await host.evaluate("window.__popup.close()");
      } finally {
        host.stepUpHandler.signedIn = true;
      }
    }, 90_000);
  },
);
