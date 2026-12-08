/**
 * Every security UI screen in Chrome (PR-U6), over the REAL app and a real
 * `createSecurityApi()` holding a little of everything (services, a group,
 * a published policy and a draft, a ban, an approval, an agent, an alert
 * rule and channel, events): each screen is checked for its landmarks and
 * one `h1`, every control's name, text contrast in the light and the dark
 * theme, a visible focus indicator on every control the Tab key reaches (in
 * document order, no positive `tabindex`), and no sideways scroll at 375 px
 * and at 1440 px. The negative control plants one problem of each kind and
 * requires each to be found; the dialog cases are keyboard only. The
 * step-up page (#937) has no frame, so it is not asked for a nav or a
 * banner; a control below shows the frame's checks still run on it.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH`).
 */
import type { Host } from "./harness";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  CHECK_CONTRAST,
  CHECK_STRUCTURE,
  CHECK_WIDTH,
  FOCUSED,
  PLANT,
} from "./a11yChecks";
import { chromePath, DIALOG, startHost, suiteName } from "./harness";
import {
  FRAMELESS,
  screenPath,
  SCREENS,
  seedScreens,
  showScreen,
} from "./screens";

/** The frame's landmarks, which a frameless screen has none of. */
const FRAME_LANDMARKS = ["landmark: no nav", "landmark: no banner (header)"];

/** How many Tab presses each screen's focus walk takes at most. */
const TABS = 30;

describe.skipIf(chromePath === undefined)(
  suiteName("security UI accessibility and layout in Chrome"),
  () => {
    let host: Host;
    const ids: Record<string, string> = {};

    /** A screen's path with the seeded ids. */
    const pathOf = (screen: string) => screenPath(screen, ids);

    /** Opens `path` and lets it settle. */
    const show = (path: string) => showScreen(host, path);

    /** The focus walk: Tab through the screen, each stop's indicator and order. */
    async function walkFocus(): Promise<string[]> {
      const out: string[] = [];
      await host.evaluate(
        "(document.activeElement?.blur(), window.scrollTo(0, 0))",
      );
      let previous: string | null = null;
      for (let i = 0; i < TABS; i++) {
        await host.view().press("Tab");
        const focused = await host.evaluate<{
          at: string;
          visible: boolean;
          order: number;
        } | null>(`(() => {
          const f = ${FOCUSED};
          if (f === null) return null;
          const all = [...document.querySelectorAll("*")];
          return { ...f, order: all.indexOf(document.activeElement) };
        })()`);
        if (focused === null) break;
        if (focused.at === previous) break;
        if (!focused.visible)
          out.push(`focus: no visible indicator on ${focused.at}`);
        previous = focused.at;
      }
      return out;
    }

    beforeAll(async () => {
      host = await startHost("a11y", {
        sizes: [
          [1440, 900],
          [375, 812],
        ],
      });
      Object.assign(ids, await seedScreens(host));
    }, 120_000);

    afterAll(async () => {
      await host?.close();
    }, 30_000);

    for (const screen of SCREENS) {
      it(`${screen}: landmarks, names, contrast (light and dark), focus, and no sideways scroll at 375 and 1440 px`, async () => {
        const problems: string[] = [];
        host.at(1440);
        await show(pathOf(screen));
        problems.push(
          ...(await host.evaluate<string[]>(CHECK_STRUCTURE)).filter(
            (line) =>
              !(FRAMELESS.includes(screen) && FRAME_LANDMARKS.includes(line)),
          ),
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
        problems.push(...(await walkFocus()));
        problems.push(
          ...(await host.evaluate<string[]>(CHECK_WIDTH)).map(
            (line) => `1440: ${line}`,
          ),
        );
        host.at(375);
        await show(pathOf(screen));
        problems.push(
          ...(await host.evaluate<string[]>(CHECK_WIDTH)).map(
            (line) => `375: ${line}`,
          ),
        );
        expect(problems).toEqual([]);
      }, 60_000);
    }

    it("negative control: one planted problem of each kind is found", async () => {
      host.at(1440);
      await show("/bans");
      await host.evaluate(PLANT);
      const structure = await host.evaluate<string[]>(CHECK_STRUCTURE);
      expect(
        structure.some(
          (line) => line.includes("has no label") && line.includes("input"),
        ),
      ).toBe(true);
      expect(
        structure.some((line) =>
          line.startsWith("name: a placeholder stands in for a label"),
        ),
      ).toBe(true);
      expect(
        structure.some((line) => line.startsWith("placeholder: none on input")),
      ).toBe(true);
      expect(
        structure.some((line) => line.startsWith("select: no empty option")),
      ).toBe(true);
      expect(
        structure.some((line) =>
          line.startsWith("select: marked always set, yet empty"),
        ),
      ).toBe(true);
      expect(structure.some((line) => line.includes("always-set-honest"))).toBe(
        false,
      );
      expect(
        structure.some((line) =>
          line.startsWith("name: a control has no name: button"),
        ),
      ).toBe(true);
      expect(
        structure.some((line) => line.startsWith("focus: a positive tabindex")),
      ).toBe(true);
      const contrast = await host.evaluate<string[]>(CHECK_CONTRAST);
      expect(contrast.some((line) => line.includes("faint text"))).toBe(true);
      const width = await host.evaluate<string[]>(CHECK_WIDTH);
      expect(width[0]).toStartWith("width: the page is");
      await host.evaluate(
        `document.querySelector('[data-planted="no-focus"]').focus()`,
      );
      const focused = await host.evaluate<{ visible: boolean }>(FOCUSED);
      expect(focused.visible).toBe(false);
    }, 60_000);

    it("the step-up page is checked without the frame's landmarks only: the rest still run on it", async () => {
      host.at(1440);
      await show("/step-up");
      const structure = await host.evaluate<string[]>(CHECK_STRUCTURE);
      // What the filter takes out is really there, and nothing else is.
      expect(structure.sort()).toEqual([...FRAME_LANDMARKS].sort());
      await host.evaluate(PLANT);
      const planted = await host.evaluate<string[]>(CHECK_STRUCTURE);
      expect(
        planted.some((line) => line.startsWith("placeholder: none on input")),
      ).toBe(true);
    }, 60_000);

    it("a dialog opens, traps focus and closes from the keyboard alone, giving focus back", async () => {
      host.at(1440);
      await show("/bans");
      // Keyboard only: focus the opener, then Enter.
      await host.evaluate(
        `document.querySelector('[data-testid="bulk-lift-open"]').focus()`,
      );
      await host.view().press("Enter");
      await host.waitFor(DIALOG);
      const inside: boolean[] = [];
      for (let i = 0; i < 8; i++) {
        await host.view().press("Tab");
        inside.push(
          (await host.evaluate<{ inDialog: boolean } | null>(FOCUSED))
            ?.inDialog === true,
        );
      }
      expect(inside.every(Boolean)).toBe(true);
      await host.view().press("Escape");
      // Closed at once; it fades out (200 ms, the kit Dialog's leaving), then
      // leaves the document. The idle popup stays, closed, so is not counted.
      await host.waitGone(DIALOG, 2_000);
      await host.waitGone("dialog.dialog:not(.idle-warning)", 2_000);
      expect(
        await host.evaluate<string | null>(
          `document.activeElement?.getAttribute("data-testid") ?? null`,
        ),
      ).toBe("bulk-lift-open");
    }, 60_000);
  },
);
