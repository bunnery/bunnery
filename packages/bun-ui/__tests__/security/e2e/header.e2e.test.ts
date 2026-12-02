/**
 * The header's operator badge in Chrome (PR-T2; the user's decision,
 * 2026-12-02, that it is always on): with a long operator name, at 375 and
 * 320 px, the badge is cut with an ellipsis, its title holds the whole name,
 * and the page never scrolls sideways. Negative control: a badge planted
 * not to shrink makes the page scroll sideways, and the width check finds it.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH`).
 */
import type { Host } from "./harness";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { CHECK_WIDTH } from "./a11yChecks";
import { chromePath, startHost, suiteName } from "./harness";

/** A name far wider than a phone's header. */
const LONG_NAME =
  "Alexandria Montgomery-Fitzgerald Wellington-Smythe of the Northern Operations Team";

/** The widths checked, px. */
const WIDTHS = [375, 320] as const;

/** Page-side: the badge's text, title, and whether its text is cut. */
const BADGE = `(() => {
  const badge = document.querySelector('[data-testid="operator-badge"]');
  if (badge === null) return null;
  const text = badge.querySelector(".operator-badge-text");
  return {
    text: badge.textContent,
    title: badge.querySelector("[title]")?.getAttribute("title") ?? null,
    cut: text !== null && text.scrollWidth > text.clientWidth,
  };
})()`;

/** Page-side: makes the badge refuse to shrink (through the CSSOM: the CSP drops style attributes). */
const PLANT_WIDE = `(() => {
  const badge = document.querySelector('[data-testid="operator-badge"]');
  for (const el of [badge, ...badge.querySelectorAll("*")]) {
    Object.assign(el.style, { maxWidth: "none", minWidth: "max-content", flexShrink: "0", overflow: "visible" });
  }
  return true;
})()`;

describe.skipIf(chromePath === undefined)(
  suiteName("security UI header: the operator badge in Chrome"),
  () => {
    let host: Host;

    beforeAll(async () => {
      host = await startHost("header", {
        sizes: WIDTHS.map((width) => [width, 800] as const),
      });
      await host.as("alice");
      for (const width of WIDTHS) {
        host.at(width);
        await host.view().navigate(`${host.origin}/blank`);
        await host.evaluate(
          `document.cookie = "name=${encodeURIComponent(LONG_NAME)}; path=/; SameSite=Strict"`,
        );
      }
    }, 60_000);

    afterAll(async () => {
      await host?.close();
    }, 30_000);

    for (const width of WIDTHS) {
      it(`${width} px: a long name is cut, read whole in its title, and the page does not scroll sideways`, async () => {
        host.at(width);
        await host.open("/", '[data-testid="operator-badge"]');
        const badge = await host.evaluate<{
          text: string;
          title: string | null;
          cut: boolean;
        } | null>(BADGE);
        expect(badge?.text).toBe(LONG_NAME);
        expect(badge?.title).toBe(`Signed in as ${LONG_NAME}`);
        expect(badge?.cut).toBe(true);
        expect(await host.evaluate<string[]>(CHECK_WIDTH)).toEqual([]);
      }, 60_000);
    }

    it("negative control: a badge that does not shrink makes the page scroll sideways", async () => {
      host.at(375);
      await host.open("/", '[data-testid="operator-badge"]');
      await host.evaluate(PLANT_WIDE);
      const problems = await host.evaluate<string[]>(CHECK_WIDTH);
      expect(problems[0]).toMatch(/^width: the page is \d+px wide/);
    }, 60_000);
  },
);
