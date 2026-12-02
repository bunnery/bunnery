/**
 * Every security UI screen at nine widths, from a 320 px phone to a 2560 px
 * monitor, in Chrome over the REAL app and a real `createSecurityApi()`
 * (the seed `a11y.e2e.test.ts` uses): the page never scrolls sideways, no
 * element sits past the viewport's edge, no table hides columns behind a
 * scroll, nothing covers a control, and on phones every control is a
 * 44 px touch target and no text is under 14 px; the app's navigation
 * shows every link at every width (`responsiveChecks.ts` says how each is
 * measured).
 *
 * Today's screens fail some of these. Those failures are listed by name in
 * {@link KNOWN_FAILURES} (screen × check × widths): a listed failure must
 * still fail, so a change that fixes one fails this test until it is taken
 * off the list, and a failure not listed fails it too. The negative
 * control plants one problem per check at 375 and 1440 px and requires
 * each to be reported.
 *
 * One Chrome view, resized between widths. Skips visibly when no Chrome is
 * found (`BUN_CHROME_PATH`).
 */
import type { Host } from "./harness";
import type { ResponsiveCheck, ResponsiveFinding } from "./responsiveChecks";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { chromePath, startHost, suiteName } from "./harness";
import {
  checkResponsive,
  PLANT_RESPONSIVE,
  RESPONSIVE_CHECKS,
} from "./responsiveChecks";
import { screenPath, SCREENS, seedScreens, showScreen } from "./screens";

/** The widths, each with a usual height for it. */
const SIZES = [
  [320, 640],
  [375, 812],
  [414, 896],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
] as const;

/** A width checked. */
type Width = (typeof SIZES)[number][0];

/** The phone widths, where the touch-target and text-size checks apply. */
const PHONES: readonly Width[] = [320, 375, 414];

/** The checks run on each screen at a width (`nav` runs once, on the shell). */
function screenChecks(width: Width): ResponsiveCheck[] {
  return ["sideways", "past-edge", "table-hidden", "obscured"].concat(
    PHONES.includes(width) ? ["touch-target", "text-size"] : [],
  ) as ResponsiveCheck[];
}

/** What {@link KNOWN_FAILURES} calls the app's frame, for the `nav` check. */
const SHELL = "shell";

/**
 * Today's failures, by screen, check and widths, measured on develop
 * 78342aa8 before the layout PRs and shrunk by PR 2 (the rail and the
 * drawer): tables hiding columns, phone touch targets and text, and the API
 * reference's operation links sitting under its header block at 320 to
 * 768 px. Each must still fail:
 * a change that fixes one fails this test until its entry (or width) is
 * removed here. A failing screen's report ends with what it fails now, in
 * this list's form.
 */
const KNOWN_FAILURES: readonly (readonly [
  screen: string,
  check: ResponsiveCheck,
  widths: readonly Width[],
])[] = [
  // 1024: the rail leaves the analytics grid room for two columns, so the
  // agents panel is half as wide (its table's priorities are PR 3's).
  ["/", "table-hidden", [320, 375, 414, 1024, 1280, 1440, 1920, 2560]],
  ["/", "touch-target", [320, 375, 414]],
  ["/", "text-size", [320, 375, 414]],
  ["/services", "table-hidden", [320, 375, 414, 768]],
  ["/services", "touch-target", [320, 375, 414]],
  ["/services", "text-size", [320, 375, 414]],
  ["/services/new", "touch-target", [320, 375, 414]],
  ["/services/new", "text-size", [320, 375, 414]],
  ["/groups", "touch-target", [320, 375, 414]],
  ["/groups", "text-size", [320, 375, 414]],
  ["/policies?scope=global", "touch-target", [320, 375, 414]],
  ["/policies?scope=global", "text-size", [320, 375, 414]],
  ["/policies/versions?scope=global", "table-hidden", [320, 375, 414]],
  ["/policies/versions?scope=global", "touch-target", [320, 375, 414]],
  ["/policies/versions?scope=global", "text-size", [320, 375, 414]],
  ["/rules?scope=global", "touch-target", [320, 375, 414]],
  ["/rules?scope=global", "text-size", [320, 375, 414]],
  ["/rules/new?scope=global", "touch-target", [320, 375, 414]],
  ["/rules/new?scope=global", "text-size", [320, 375, 414]],
  ["/rules/test?scope=service%3Acheckout", "touch-target", [320, 375, 414]],
  ["/rules/test?scope=service%3Acheckout", "text-size", [320, 375, 414]],
  ["/lists?scope=global", "table-hidden", [320, 375, 414, 768, 1024]],
  ["/lists?scope=global", "touch-target", [320, 375, 414]],
  ["/lists?scope=global", "text-size", [320, 375, 414]],
  ["/lists/new?scope=global", "touch-target", [320, 375, 414]],
  ["/lists/new?scope=global", "text-size", [320, 375, 414]],
  ["/bans", "table-hidden", [320, 375, 414, 768]],
  ["/bans", "touch-target", [320, 375, 414]],
  ["/bans", "text-size", [320, 375, 414]],
  ["/bans/new", "touch-target", [320, 375, 414]],
  ["/bans/new", "text-size", [320, 375, 414]],
  ["/bans/:ban", "touch-target", [320, 375, 414]],
  ["/bans/:ban", "text-size", [320, 375, 414]],
  ["/bans/auto", "touch-target", [320, 375, 414]],
  ["/bans/auto", "text-size", [320, 375, 414]],
  ["/events", "table-hidden", [320, 375, 414, 768, 1024]],
  ["/events", "touch-target", [320, 375, 414]],
  ["/events", "text-size", [320, 375, 414]],
  ["/audit", "table-hidden", [320, 375, 414]],
  ["/audit", "touch-target", [320, 375, 414]],
  ["/audit", "text-size", [320, 375, 414]],
  ["/audit/1", "touch-target", [320, 375, 414]],
  ["/audit/1", "text-size", [320, 375, 414]],
  ["/approvals", "table-hidden", [320, 375, 414]],
  ["/approvals", "touch-target", [320, 375, 414]],
  ["/approvals", "text-size", [320, 375, 414]],
  [
    "/approvals/:approval",
    "table-hidden",
    [320, 375, 414, 768, 1024, 1280, 1440],
  ],
  ["/approvals/:approval", "touch-target", [320, 375, 414]],
  ["/approvals/:approval", "text-size", [320, 375, 414]],
  ["/agents", "table-hidden", [320, 375, 414]],
  ["/agents", "touch-target", [320, 375, 414]],
  ["/agents", "text-size", [320, 375, 414]],
  ["/agents/new", "touch-target", [320, 375, 414]],
  ["/agents/new", "text-size", [320, 375, 414]],
  ["/agents/checkout-1", "touch-target", [320, 375, 414]],
  ["/agents/checkout-1", "text-size", [320, 375, 414]],
  ["/alerts", "touch-target", [320, 375, 414]],
  ["/alerts", "text-size", [320, 375, 414]],
  ["/alerts/rules", "table-hidden", [320, 375, 414]],
  ["/alerts/rules", "touch-target", [320, 375, 414]],
  ["/alerts/rules", "text-size", [320, 375, 414]],
  ["/alerts/rules/:rule", "touch-target", [320, 375, 414]],
  ["/alerts/rules/:rule", "text-size", [320, 375, 414]],
  ["/alerts/channels", "table-hidden", [320, 375, 414]],
  ["/alerts/channels", "touch-target", [320, 375, 414]],
  ["/alerts/channels", "text-size", [320, 375, 414]],
  ["/alerts/channels/:channel", "touch-target", [320, 375, 414]],
  ["/alerts/channels/:channel", "text-size", [320, 375, 414]],
  ["/alerts/deliveries", "table-hidden", [320, 375, 414]],
  ["/alerts/deliveries", "touch-target", [320, 375, 414]],
  ["/alerts/deliveries", "text-size", [320, 375, 414]],
  ["/alerts/dead-letters", "table-hidden", [320, 375, 414]],
  ["/alerts/dead-letters", "touch-target", [320, 375, 414]],
  ["/alerts/dead-letters", "text-size", [320, 375, 414]],
  ["/api", "touch-target", [320, 375, 414]],
  ["/api", "text-size", [320, 375, 414]],
  ["/api", "obscured", [320, 375, 414, 768]],
];

/** `screen@width:check`, the key a failure is known by. */
const key = (screen: string, width: number, check: ResponsiveCheck) =>
  `${screen}@${width}:${check}`;

/** The known failures, keyed. */
const KNOWN = new Set(
  KNOWN_FAILURES.flatMap(([screen, check, widths]) =>
    widths.map((width) => key(screen, width, check)),
  ),
);

/**
 * Compares what `screen` showed at each width with its known failures:
 * one line per failure not listed, and per listed failure that passed.
 */
function compare(
  screen: string,
  observed: ReadonlyMap<Width, readonly ResponsiveFinding[]>,
  ran: (width: Width) => readonly ResponsiveCheck[],
): string[] {
  const problems: string[] = [];
  const failing = new Map<ResponsiveCheck, Width[]>();
  for (const [width, findings] of observed) {
    for (const finding of findings) {
      failing.set(finding.check, [
        ...(failing.get(finding.check) ?? []),
        width,
      ]);
      if (!KNOWN.has(key(screen, width, finding.check)))
        problems.push(
          `${screen} at ${width} px: ${finding.check} fails (${finding.count}), and it is not a known failure: ${finding.examples.join("; ")}`,
        );
    }
    for (const check of ran(width)) {
      if (
        KNOWN.has(key(screen, width, check)) &&
        !findings.some((finding) => finding.check === check)
      )
        problems.push(
          `${screen} at ${width} px: ${check} now passes; remove it from KNOWN_FAILURES`,
        );
    }
  }
  if (problems.length > 0) {
    const entries = [...failing].map(
      ([check, widths]) =>
        `  [${JSON.stringify(screen)}, ${JSON.stringify(check)}, [${widths.join(", ")}]],`,
    );
    problems.push(
      `what ${screen} fails now, as KNOWN_FAILURES entries:\n${entries.join("\n") || "  (nothing)"}`,
    );
  }
  return problems;
}

describe.skipIf(chromePath === undefined)(
  suiteName("security UI responsive layout in Chrome"),
  () => {
    let host: Host;
    const ids: Record<string, string> = {};

    /** Sizes the one view, and opens `path` at that size. */
    async function at(width: Width, path: string): Promise<void> {
      const [, height] = SIZES.find(([w]) => w === width)!;
      await host.view().resize(width, height);
      await showScreen(host, path);
      const inner = await host.evaluate<number>("innerWidth");
      if (inner !== width)
        throw new Error(`the view is ${inner} px wide, not ${width}`);
    }

    /**
     * Opens the nav drawer when the frame has one (below 768 px: the menu
     * button is shown), so the nav check sees its links; resolves whether
     * it did.
     */
    async function openDrawer(): Promise<boolean> {
      return host.evaluate<boolean>(`(async () => {
        const menu = document.querySelector(".app-menu-button");
        if (!menu || getComputedStyle(menu).display === "none") return false;
        if (menu.getAttribute("aria-expanded") !== "true") menu.click();
        await new Promise((resolve) => setTimeout(resolve, 250));
        return true;
      })()`);
    }

    beforeAll(async () => {
      host = await startHost("responsive", { sizes: [[1440, 900]] });
      Object.assign(ids, await seedScreens(host));
      // A Chrome view that has not navigated cannot be resized yet
      // (oven-sh/bun#49900, docs/bun-bugs/webview-resize-before-navigate.md).
      await showScreen(host, "/services");
    }, 120_000);

    afterAll(async () => {
      await host?.close();
    }, 30_000);

    it("KNOWN_FAILURES names only screens, checks and widths that are checked, each once", () => {
      const problems: string[] = [];
      const seen = new Set<string>();
      for (const [screen, check, widths] of KNOWN_FAILURES) {
        if (
          screen === SHELL
            ? check !== "nav"
            : !SCREENS.includes(screen as never)
        )
          problems.push(`${screen}: not a screen (or "${SHELL}" with nav)`);
        if (!RESPONSIVE_CHECKS.includes(check))
          problems.push(`${screen}: ${check} is not a check`);
        for (const width of widths) {
          if (screen !== SHELL && !screenChecks(width).includes(check))
            problems.push(`${screen}: ${check} does not run at ${width} px`);
          const name = key(screen, width, check);
          if (seen.has(name)) problems.push(`${name} is listed twice`);
          seen.add(name);
        }
      }
      expect(problems).toEqual([]);
    });

    it("the shell's navigation shows every link at every width", async () => {
      const observed = new Map<Width, readonly ResponsiveFinding[]>();
      for (const [width] of SIZES) {
        await at(width, "/services");
        // Below 768 px the nav is a drawer: its links are checked open.
        await openDrawer();
        observed.set(
          width,
          await host.evaluate<ResponsiveFinding[]>(checkResponsive(["nav"])),
        );
      }
      expect(compare(SHELL, observed, () => ["nav"])).toEqual([]);
    }, 120_000);

    for (const screen of SCREENS) {
      it(`${screen}: no sideways scroll, nothing past the edge, no hidden columns, nothing covered; phone-sized targets and text`, async () => {
        const observed = new Map<Width, readonly ResponsiveFinding[]>();
        for (const [width] of SIZES) {
          await at(width, screenPath(screen, ids));
          observed.set(
            width,
            await host.evaluate<ResponsiveFinding[]>(
              checkResponsive(screenChecks(width)),
            ),
          );
        }
        expect(compare(screen, observed, screenChecks)).toEqual([]);
      }, 120_000);
    }

    /** Each check's planted element, as its finding describes it. */
    const PLANTED: Record<ResponsiveCheck, string> = {
      sideways: "the page is",
      "past-edge": "“wide”",
      "table-hidden": "column 0",
      "touch-target": "“x”",
      "text-size": "small print",
      nav: "off the edge",
      obscured: "covered",
    };

    for (const width of [375, 1440] as const) {
      it(`negative control at ${width} px: one planted problem per check is reported`, async () => {
        await at(width, "/bans");
        const before = await host.evaluate<ResponsiveFinding[]>(
          checkResponsive(RESPONSIVE_CHECKS),
        );
        await host.evaluate(PLANT_RESPONSIVE);
        const after = await host.evaluate<ResponsiveFinding[]>(
          checkResponsive(RESPONSIVE_CHECKS),
        );
        // On a phone the nav's plant is seen with the drawer open, as the
        // shell's nav case checks it.
        if (await openDrawer()) {
          const nav = await host.evaluate<ResponsiveFinding[]>(
            checkResponsive(["nav"]),
          );
          after.splice(
            0,
            after.length,
            ...after.filter((each) => each.check !== "nav"),
            ...nav,
          );
        }
        const missed = RESPONSIVE_CHECKS.filter((check) => {
          const finding = after.find((each) => each.check === check);
          return (
            finding?.examples.some((line) => line.includes(PLANTED[check])) !==
            true
          );
        });
        expect(missed).toEqual([]);
        // Nothing planted was reported before the plant.
        expect(
          before.flatMap((finding) =>
            finding.examples.filter((line) =>
              RESPONSIVE_CHECKS.some(
                (check) =>
                  check !== "sideways" && line.includes(PLANTED[check]),
              ),
            ),
          ),
        ).toEqual([]);
      }, 60_000);
    }
  },
);
