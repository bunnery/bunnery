/**
 * The security UI's idle timeout and Sessions screen in Chrome (PR-IT5,
 * idle-timeout plan §9, §12), over the REAL app and a real
 * `createSecurityApi()` with the `sessions` hooks and a clock the test
 * moves:
 *
 * - **The warning and the lock** at 390, 768 and 1440 px: no sideways
 *   scroll, the accessibility checks (names, contrast in both themes,
 *   structure), and unlocking with the password puts the page back.
 * - **Two tabs** (a second window of the same profile): locking one locks
 *   the other, unlocking one unlocks the other, and "Stay signed in" in one
 *   closes the other's popup.
 * - **Motion**: the popup and the kit's `Dialog` fade out as they fade in,
 *   and not at all under `prefers-reduced-motion`.
 * - **Theming**: a custom `theme` reaches the popup and the lock on the
 *   UI's own page; mounted in a host page with `mountSecurityUi`, the popup
 *   sits inside the mount root, its native `<dialog>` in the top layer still
 *   inheriting the root's tokens, and a host rule as specific as the UI's,
 *   linked after it, restyles it. The negative control: the same popup
 *   outside the root fails the check.
 * - **The Sessions screen** at the three widths, with the accessibility
 *   checks.
 *
 * With `IT5_SHOTS_DIR` set it saves screenshots of the Sessions screen, the
 * warning and the lock at 390 and 1440 px, light and dark.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH`).
 */
import type { RouterHandler } from "@bunnery/common";
import type { Host } from "./harness";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { securityUiMountTags } from "../../../lib/security/securityUi";
import {
  CHECK_CONTRAST,
  CHECK_STRUCTURE,
  CHECK_WIDTH,
  SETTLE_ANIMATIONS,
} from "./a11yChecks";
import { chromePath, startHost, suiteName } from "./harness";

/** Where to save the screenshots, when asked. */
const SHOTS = process.env.IT5_SHOTS_DIR;

/** The widths, each with a usual height. */
const SIZES = [
  [1440, 900],
  [768, 1024],
  [390, 844],
] as const;

/** The custom theme: a violet accent and a darker danger text, both AA on the light palette. */
const THEME = { light: { accent: "#6d28d9", dangerText: "#9f1239" } };

/** The frame's landmarks, which the lock (it replaces the page) has none of. */
const FRAME_LANDMARKS = ["landmark: no nav", "landmark: no banner (header)"];

/** A host rule as specific as the UI's own, linked after its stylesheets. */
const HOST_OVERRIDE = `[data-bun-ui="security"] .idle-warning { border-top: 6px solid #0a7d32; }`;

/**
 * Page-side: what is wrong with `el`'s theming, as a list. The popup must
 * read the custom accent, wear the host's override and sit in the root.
 */
const CHECK_THEMED = `((el) => {
  const problems = [];
  const style = getComputedStyle(el);
  const accent = style.getPropertyValue("--accent").trim().toLowerCase();
  if (accent !== "#6d28d9") problems.push("accent: " + (accent || "unset"));
  if (style.borderTopColor !== "rgb(10, 125, 50)" || style.borderTopWidth !== "6px")
    problems.push("host override: " + style.borderTopWidth + " " + style.borderTopColor);
  if (el.closest('[data-bun-ui="security"]') === null) problems.push("outside the root");
  const stay = [...el.querySelectorAll("button")].find((b) => b.textContent.trim() === "Stay signed in");
  const background = stay ? getComputedStyle(stay).backgroundColor : "none";
  if (background !== "rgb(109, 40, 217)") problems.push("Stay signed in: " + background);
  return problems;
})`;

describe.skipIf(chromePath === undefined)(
  suiteName("security UI idle timeout and Sessions screen in Chrome"),
  () => {
    let host: Host;

    /** Saves the 390 and 1440 px views' screenshots as `<name>-<width>-<theme>.png`, when asked. */
    async function shoot(name: string, width: number, theme: string) {
      if (SHOTS === undefined || (width !== 390 && width !== 1440)) return;
      // A screen's picture is taken with nothing of the guard over it: the
      // first answer's cover fades out for 200 ms after the page shows.
      if (name.startsWith("sessions"))
        expect(
          await host.evaluate<number>(
            `document.querySelectorAll(".idle-overlay").length`,
          ),
        ).toBe(0);
      await Bun.write(
        join(SHOTS, `${name}-${width}-${theme}.png`),
        await host.view().screenshot({ encoding: "buffer" }),
      );
    }

    /**
     * Lays a leaving cover (as the guard draws it while it fades out) over
     * the page as it is, held opaque, and lists any part of its card the
     * page draws over or the viewport cuts off. `control` gives it the old
     * placement (absolute, under the sticky header), for the negative control.
     */
    const LEAVING_CARD = (control: boolean) => `(() => {
      const guard = document.querySelector(".idle-guard");
      const overlay = document.createElement("div");
      overlay.className = "idle-overlay";
      overlay.dataset.leaving = "";
      overlay.dataset.ownsPage = "";
      // Measured, not faded; elementFromPoint skips pointer-events: none.
      overlay.style.cssText = "opacity: 1; transition: none; pointer-events: auto;"
        + (${control} ? " position: absolute; z-index: 1;" : "");
      overlay.innerHTML = '<section class="idle-screen"><div class="idle-card"><h1 class="screen-title idle-card-title">Opening Security e2e</h1><p class="idle-card-text">Checking your session…</p></div></section>';
      guard.append(overlay);
      const card = overlay.querySelector(".idle-card");
      const box = card.getBoundingClientRect();
      const title = card.querySelector("h1").getBoundingClientRect();
      const problems = [];
      if (box.top < 0 || box.bottom > innerHeight) problems.push("outside the viewport: " + Math.round(box.top) + ".." + Math.round(box.bottom));
      const points = {
        "title": [(title.left + title.right) / 2, title.top + 2],
        "top left": [box.left + 4, box.top + 4],
        "top right": [box.right - 4, box.top + 4],
        "bottom left": [box.left + 4, box.bottom - 4],
        "bottom right": [box.right - 4, box.bottom - 4],
      };
      for (const [where, [x, y]] of Object.entries(points)) {
        const hit = document.elementFromPoint(x, y);
        if (hit === null || !card.contains(hit)) problems.push(where + " under " + (hit ? hit.tagName.toLowerCase() + "." + [...hit.classList].join(".") : "nothing"));
      }
      overlay.remove();
      return problems;
    })()`;

    /** Sets the idle timeout (as alice, stepped up; approvals are off). */
    async function setPolicy(policy: Record<string, unknown>) {
      const read = await host.call("GET", "/session-policy");
      const saved = await host.call(
        "PUT",
        "/session-policy",
        {
          policy: {
            enabled: true,
            timeout: "1m",
            warnBefore: "30s",
            activity: ["navigation", "write"],
            onExpire: "lock",
            unlockWith: "password",
            ...policy,
          },
          revision: (read.body as { revision: number | null }).revision,
        },
        "alice",
        true,
      );
      if (saved.status !== 200)
        throw new Error(
          `the policy answered ${saved.status}: ${JSON.stringify(saved.body)}`,
        );
    }

    /** A new session in every view: a fresh `sid` cookie, so no earlier test's lock carries over. */
    async function freshSession() {
      const sid = crypto.randomUUID();
      for (const view of host.views) {
        await view.navigate(`${host.origin}/blank`);
        await view.evaluate(
          `document.cookie = "sid=${sid}; path=/; SameSite=Strict"`,
        );
      }
    }

    /**
     * Asks `GET /session` from the page, so the API has started this session's
     * clock before a test moves it: on a loaded machine the page's own first
     * ask can land after `advance`, and the session would start there.
     */
    const started = () =>
      host.evaluate<number>(
        `fetch("${host.api.basePath}/session", { credentials: "same-origin" }).then((r) => r.status)`,
      );

    /** Makes the page ask the server now, as a tab coming back does. */
    const resync = (win = "window") =>
      host.evaluate(
        `(${win}.document.dispatchEvent(new Event("visibilitychange")), true)`,
      );

    /**
     * Makes the page ask the server, as a tab coming back does, until
     * `selector` shows. Once is not enough on a loaded machine: the tracker
     * listens for the tab coming back only after its first answer, which can
     * land after the event (and was computed before the clock moved).
     */
    async function resyncUntil(selector: string) {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        await resync();
        if (
          await host.evaluate<boolean>(
            `!!document.querySelector(${JSON.stringify(selector)})`,
          )
        )
          return;
        await Bun.sleep(250);
      }
      await host.waitFor(selector, "", 1);
    }

    /** Emulates `prefers-reduced-motion` on the active view (which must show a page first; it lasts across navigations). */
    const motion = async (reduced: boolean) => {
      await host.view().navigate(`${host.origin}/blank`);
      await host.view().cdp("Emulation.setEmulatedMedia", {
        features: [
          {
            name: "prefers-reduced-motion",
            value: reduced ? "reduce" : "no-preference",
          },
        ],
      });
    };

    /** Opens `path` in a new session, then moves the clock to the warning. */
    async function toWarning(path = "/bans") {
      await freshSession();
      await host.open(path, "[data-testid=operator-badge]");
      expect(await started()).toBe(200);
      host.advance(35_000);
      await resyncUntil("dialog.idle-warning[open]");
      await host.evaluate("new Promise((r) => setTimeout(r, 300))");
    }

    /** Opens `path` in a new session, then moves the clock past the end. */
    async function toLock(path = "/bans") {
      await freshSession();
      await host.open(path, "[data-testid=operator-badge]");
      expect(await started()).toBe(200);
      host.advance(61_000);
      await resyncUntil("[data-testid=idle-lock]");
      await host.evaluate("new Promise((r) => setTimeout(r, 300))");
    }

    /** The accessibility and width checks, in both themes; `frameless` drops the frame's landmarks. */
    async function a11y(frameless: boolean): Promise<string[]> {
      const problems = (await host.evaluate<string[]>(CHECK_STRUCTURE)).filter(
        (line) => !(frameless && FRAME_LANDMARKS.includes(line)),
      );
      for (const theme of ["light", "dark"] as const) {
        await host.evaluate(
          `document.documentElement.setAttribute("data-theme", "${theme}")`,
        );
        problems.push(
          ...(await host.evaluate<string[]>(CHECK_CONTRAST)).map(
            (line) => `${theme}: ${line}`,
          ),
        );
      }
      await host.evaluate(
        `document.documentElement.setAttribute("data-theme", "light")`,
      );
      problems.push(...(await host.evaluate<string[]>(CHECK_WIDTH)));
      return problems;
    }

    beforeAll(async () => {
      host = await startHost("idle", {
        sizes: SIZES,
        idle: true,
        approvals: "off",
        // One custom string (idleText), on the UI's page and through the mount.
        ui: {
          theme: THEME,
          idleText: { warningTitle: "Still with us, {app}?" },
        },
        routes: async (app, ui) => {
          const tags = await securityUiMountTags(ui);
          app.get("/host-override.css", (_req, res) => {
            res.status(200).set("content-type", "text/css").send(HOST_OVERRIDE);
          });
          const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Acme admin</title>
<style>body { margin: 0; font: 18px Georgia, serif; } .host-header { padding: 12px 16px; background: #1e293b; color: #f8fafc; }</style>
${tags.html}
<link rel="stylesheet" href="/host-override.css">
</head>
<body>
<header class="host-header">Acme admin</header>
<div id="content"></div>
<script type="module">
const mod = await import(${JSON.stringify(tags.module.href)});
window.__ui = mod.mountSecurityUi(document.getElementById("content"), { ...${JSON.stringify(ui.config)}, basePath: "/host" });
</script>
</body>
</html>`;
          const serve: RouterHandler = (_req, res) => {
            res
              .status(200)
              .set("content-type", "text/html; charset=utf-8")
              .send(page);
          };
          app.get("/host", serve);
          app.get("/host/*", serve);
        },
      });
      await setPolicy({});
    }, 120_000);

    afterAll(async () => {
      await host?.close();
    }, 30_000);

    for (const [width] of SIZES) {
      it(`at ${width} px: the warning and the lock pass the accessibility checks, and unlocking puts the page back`, async () => {
        host.at(width);
        await motion(false);
        const problems: string[] = [];
        await toWarning();
        problems.push(...(await a11y(false)).map((line) => `warning: ${line}`));
        for (const theme of ["light", "dark"]) {
          await host.evaluate(
            `document.documentElement.setAttribute("data-theme", "${theme}")`,
          );
          await shoot("warning", width, theme);
        }
        await host.evaluate(
          `document.documentElement.setAttribute("data-theme", "light")`,
        );

        await toLock();
        problems.push(...(await a11y(true)).map((line) => `lock: ${line}`));
        // The page is out of the document; the title names the app, not the screen.
        expect(
          await host.evaluate<{ stage: boolean; title: string }>(
            `({ stage: document.querySelector("[data-testid=idle-stage]") !== null, title: document.title })`,
          ),
        ).toEqual({ stage: false, title: "Security e2e is locked" });
        for (const theme of ["light", "dark"]) {
          await host.evaluate(
            `document.documentElement.setAttribute("data-theme", "${theme}")`,
          );
          await shoot("lock", width, theme);
        }
        await host.evaluate(
          `document.documentElement.setAttribute("data-theme", "light")`,
        );
        expect(problems).toEqual([]);

        // A wrong password says how many tries are left; the right one unlocks.
        await host.fill(
          "[data-testid=idle-lock] input[type=password]",
          "wrong",
        );
        await host.clickButton("Unlock");
        // The failure's live region is there, empty, before the answer: wait for its words.
        await host.waitFor("[data-testid=idle-lock-failure]", "tries left");
        await host.fill(
          "[data-testid=idle-lock] input[type=password]",
          "right",
        );
        await host.clickButton("Unlock");
        await host.waitFor("[data-testid=operator-badge]");
        await host.waitGone("[data-testid=idle-lock]");
      }, 90_000);
    }

    it("two tabs: a lock in one locks the other, an unlock in one unlocks the other, and Stay signed in closes the other's popup", async () => {
      host.at(1440);
      await motion(false);
      await freshSession();
      await host.open("/bans", "[data-testid=operator-badge]");
      // Opened from a click, as a person opens a tab (a script's window.open is blocked).
      await host.evaluate(`(() => {
        const button = document.createElement("button");
        button.id = "open-second-tab";
        button.textContent = "Second tab";
        button.style.cssText = "position:fixed;top:0;left:0;z-index:9999";
        button.onclick = () => { window.__other = window.open(location.href, "second-tab"); button.remove(); };
        document.body.append(button);
        return true;
      })()`);
      await host.click("#open-second-tab");
      /** Waits for `selector` in the second tab. */
      const inOther = async (selector: string, present = true) => {
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
          const found = await host.evaluate<boolean>(
            `!!(window.__other && window.__other.document && window.__other.document.querySelector(${JSON.stringify(selector)}))`,
          );
          if (found === present) return;
          await Bun.sleep(100);
        }
        throw new Error(
          `the second tab: ${selector} ${present ? "never showed" : "never went"}`,
        );
      };
      try {
        await inOther("[data-testid=operator-badge]");
        // The second tab is in front, so the first is hidden: a hidden tab
        // does not re-ask the server when it is told to (it waits to be seen).
        expect(await host.evaluate<string>("document.visibilityState")).toBe(
          "hidden",
        );
        expect(await started()).toBe(200);
        host.advance(35_000);
        await resync("window.__other");
        await inOther("dialog.idle-warning[open]");
        // The first tab comes to the front: seen again, it asks, and warns too.
        await host.view().cdp("Page.bringToFront", {});
        await resync();
        await host.waitFor("dialog.idle-warning[open]");
        // Stay signed in here closes the other tab's popup.
        await host.clickButton("Stay signed in", "dialog.idle-warning");
        await host.waitGone("dialog.idle-warning[open]");
        await inOther("dialog.idle-warning[open]", false);

        // Locked here: the other locks too, though it is not in front.
        host.advance(61_000);
        await resync();
        await host.waitFor("[data-testid=idle-lock]");
        await inOther("[data-testid=idle-lock]");
        // Unlocked here: the other comes back.
        await host.fill(
          "[data-testid=idle-lock] input[type=password]",
          "right",
        );
        await host.clickButton("Unlock");
        await host.waitFor("[data-testid=operator-badge]");
        await inOther("[data-testid=operator-badge]");
        await inOther("[data-testid=idle-lock]", false);
      } finally {
        // Always: a window left open keeps this view hidden for later tests.
        await host.evaluate("(window.__other?.close(), true)");
      }
    }, 90_000);

    it("the popup and the kit's Dialog fade out as they fade in; under reduced motion, not at all", async () => {
      host.at(1440);
      /** Closes `selector`'s dialog with `close` and reads it 60 ms later. */
      const leaving = (selector: string, close: string) =>
        host.evaluate<{
          before: string;
          display: string;
          running: number;
        }>(`(() => {
          const dialog = document.querySelector(${JSON.stringify(selector)});
          const before = getComputedStyle(dialog).transitionDuration;
          ${close};
          // Read once 60 ms and two frames have passed: a busy machine can
          // delay the frame an instant transition ends in past a fixed wait.
          return new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
            before,
            display: dialog.isConnected ? getComputedStyle(dialog).display : "gone",
            running: dialog.isConnected ? dialog.getAnimations().length : 0,
          }))), 60));
        })()`);
      const stay = `[...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "Stay signed in").click()`;
      const cancel = `[...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "Cancel").click()`;

      for (const reduced of [false, true]) {
        await motion(reduced);
        await toWarning();
        const popup = await leaving("dialog.idle-warning", stay);
        // The kit's Dialog, on the same page.
        await host.click("[data-testid=bulk-lift-open]");
        await host.waitFor("dialog.dialog[open]:not(.idle-warning)");
        await host.evaluate("new Promise((r) => setTimeout(r, 300))");
        const kit = await leaving(
          "dialog.dialog[open]:not(.idle-warning)",
          cancel,
        );
        if (reduced) {
          // Every transition is instant (base.css's 0.01ms), so neither moves;
          // both are hidden or gone by the next frames. Read from the CSS, not
          // a clock: a loaded machine can hold a frame past any fixed wait.
          for (const each of [popup.before, kit.before]) {
            expect(
              each.split(", ").every((one) => Number.parseFloat(one) <= 0.001),
            ).toBe(true);
          }
          await host.waitFor("dialog.idle-warning:not([open])");
          await host.waitGone("dialog.dialog:not(.idle-warning)", 5_000);
          expect(
            await host.evaluate<string>(
              `getComputedStyle(document.querySelector("dialog.idle-warning")).display`,
            ),
          ).toBe("none");
        } else {
          expect(popup.before.split(", ")).toContain("0.2s");
          expect(kit.before.split(", ")).toContain("0.2s");
          // Closed, yet still shown and fading: the leaving is animated.
          expect(popup.display).toBe("block");
          expect(popup.running).toBeGreaterThan(0);
          expect(kit.display).toBe("block");
          expect(kit.running).toBeGreaterThan(0);
        }
      }
      await motion(false);
    }, 90_000);

    it("a custom theme and wording reach the popup and the lock on the UI's own page", async () => {
      host.at(1440);
      await toWarning();
      const popup = await host.evaluate<{
        accent: string;
        stay: string;
      }>(`(() => {
        const dialog = document.querySelector("dialog.idle-warning");
        const stay = [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "Stay signed in");
        return { accent: getComputedStyle(dialog).getPropertyValue("--accent").trim(), stay: getComputedStyle(stay).backgroundColor };
      })()`);
      expect(popup).toEqual({ accent: "#6d28d9", stay: "rgb(109, 40, 217)" });
      // The host's wording (idleText.warningTitle), {app} filled.
      expect(
        await host.evaluate<string>(
          `document.querySelector("dialog.idle-warning h2").textContent`,
        ),
      ).toBe("Still with us, Security e2e?");
      await toLock();
      const unlock = await host.evaluate<string>(`(() => {
        const button = [...document.querySelectorAll("[data-testid=idle-lock] button")].find((b) => b.textContent.trim() === "Unlock");
        return getComputedStyle(button).backgroundColor;
      })()`);
      expect(unlock).toBe("rgb(109, 40, 217)");
    }, 60_000);

    it("mounted with mountSecurityUi: the popup is inside the root, takes the theme and the host's override; outside the root it fails the same check", async () => {
      host.at(1440);
      await motion(false);
      await freshSession();
      await host.view().navigate(`${host.origin}/host/bans`);
      await host.waitFor('[data-bun-ui="security"] h1');
      expect(await started()).toBe(200);
      host.advance(35_000);
      await resyncUntil('[data-bun-ui="security"] dialog.idle-warning[open]');
      await host.evaluate("new Promise((r) => setTimeout(r, 300))");
      const inside = await host.evaluate<string[]>(
        `${CHECK_THEMED}(document.querySelector("dialog.idle-warning"))`,
      );
      expect(inside).toEqual([]);
      // The wording came through the mount's options (ui.config.idleText).
      expect(
        await host.evaluate<string>(
          `document.querySelector('[data-bun-ui="security"] dialog.idle-warning h2').textContent`,
        ),
      ).toBe("Still with us, Security e2e?");
      // The modal is in the top layer, yet a DOM child of the root.
      expect(
        await host.evaluate<boolean>(
          `document.querySelector("dialog.idle-warning").matches(":modal")`,
        ),
      ).toBe(true);
      // Contrast holds with the custom theme in the mount.
      expect(await host.evaluate<string[]>(CHECK_CONTRAST)).toEqual([]);
      // Negative control: the same popup outside the root fails the check.
      const outside = await host.evaluate<string[]>(`(() => {
        const copy = document.querySelector("dialog.idle-warning").cloneNode(true);
        copy.removeAttribute("open");
        document.body.append(copy);
        copy.show();
        const problems = ${CHECK_THEMED}(copy);
        copy.remove();
        return problems;
      })()`);
      expect(outside).toContain("outside the root");
      expect(outside.some((line) => line.startsWith("accent:"))).toBe(true);
      expect(outside.some((line) => line.startsWith("host override:"))).toBe(
        true,
      );
      // The host's page stays: the lock covers the UI only.
      host.advance(61_000);
      await resyncUntil('[data-bun-ui="security"] [data-testid=idle-lock]');
      expect(
        await host.evaluate<string>(
          `document.querySelector(".host-header").textContent`,
        ),
      ).toBe("Acme admin");
      await host.evaluate("(window.__ui.unmount(), true)");
    }, 60_000);

    for (const [width] of SIZES) {
      it(`the Sessions screen at ${width} px passes the accessibility checks`, async () => {
        host.at(width);
        await setPolicy({ enabled: false });
        await freshSession();
        await host.open("/sessions", "[data-testid=sessions-save]");
        // With the timeout off, the page is not covered: the first answer
        // takes away the "Checking your session" cover within its fade.
        await host.waitGone(".idle-overlay", 3_000);
        // The screen's content fades in where its skeleton stood; mid-fade
        // it is its own stacking context, which would lift the header's.
        await host.evaluate(SETTLE_ANIMATIONS);
        // The cover, fading out over the page that came back, shows its whole
        // card: above the sticky header and the action bar, in the viewport.
        expect(await host.evaluate<string[]>(LEAVING_CARD(false))).toEqual([]);
        if (width === 390) {
          // Negative control: where it was (absolute, z-index 1), the header
          // cut its top off at phone width.
          expect(
            (await host.evaluate<string[]>(LEAVING_CARD(true))).some(
              (line) =>
                line.startsWith("title under") || line.startsWith("top"),
            ),
          ).toBe(true);
        }
        const problems = await a11y(false);
        for (const theme of ["light", "dark"]) {
          await host.evaluate(
            `document.documentElement.setAttribute("data-theme", "${theme}")`,
          );
          await shoot("sessions", width, theme);
        }
        await host.evaluate(
          `document.documentElement.setAttribute("data-theme", "light")`,
        );
        // A wrong value shows its message next to the field, in the layout.
        await host.fill("[data-testid=sessions-timeout]", "30s");
        await host.view().press("Tab");
        await host.waitFor(".field-error", "Choose from 1 minute to 24 hours.");
        problems.push(...(await host.evaluate<string[]>(CHECK_WIDTH)));
        if (width === 390) await shoot("sessions-error", width, "light");
        expect(problems).toEqual([]);
        await setPolicy({});
      }, 60_000);
    }
  },
);
