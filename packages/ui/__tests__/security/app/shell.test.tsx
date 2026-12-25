/**
 * The security app's frame under each `shell` (embedding.md §2; the user's
 * decision 2026-11-18, §12 item 7), and its sections as one list: the nav
 * renders the browser contract's `SECURITY_SECTIONS`, filtered by the kit's
 * `sectionsFor` exactly as a host's side menu would be.
 */
import type { SecurityApiPermission } from "@bunnery/security/control/contract";
import { describe, expect, it } from "bun:test";
import { readUiConfig } from "../../../app/security/config";
import { BREAK_GLASS_STORAGE_KEY } from "../../../app/security/session/breakGlass";
import { SECURITY_UI_CONFIG_ELEMENT_ID } from "../../../lib/security/browser/config.ts";
import { sectionsFor } from "../../../lib/kit/browser/sections";
import type { SecurityUiSectionId } from "../../../lib/security/browser/sections";
import { SECURITY_SECTIONS } from "../../../lib/security/browser/sections";
import { LOADED, page, setupDom, waitFor, within } from "./dom";
import { securityConfig } from "./config";
import { defaultRoutes } from "./mockApi";
import { renderApp } from "./renderApp";

setupDom();

/** The labels of the links inside the element with `testId`. */
async function linkLabels(testId: string): Promise<string[]> {
  const nav = await page().findByTestId(testId, {}, LOADED);
  return within(nav)
    .queryAllByRole("link")
    .map((link) => link.textContent ?? "");
}

/** Every permission, granted: what the default routes grant on the global scope. */
const EVERYTHING = () => true;

describe("SECURITY_SECTIONS is the nav's list", () => {
  it("in order, label and path, for an operator granted everything", async () => {
    renderApp();
    expect(await linkLabels("nav")).toEqual(
      SECURITY_SECTIONS.map((section) => section.label),
    );
    const hrefs = within(page().getByTestId("nav"))
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(
      SECURITY_SECTIONS.map((section) =>
        section.path === "/" ? "/security" : `/security${section.path}`,
      ),
    );
    expect(
      sectionsFor(SECURITY_SECTIONS, EVERYTHING).map((s) => s.label),
    ).toEqual(SECURITY_SECTIONS.map((s) => s.label));
  });

  it("filtered as sectionsFor filters it, for an operator granted part", async () => {
    const granted: Partial<Record<SecurityApiPermission, true>> = {
      "bans:read": true,
      "audit:read": true,
    };
    // An explicit scope: the default is global only with policy:read there.
    renderApp({
      path: "/?scope=global",
      routes: defaultRoutes({ permissions: { global: granted } }),
    });
    const expected = sectionsFor(
      SECURITY_SECTIONS,
      (permission) => granted[permission] === true,
    ).map((section) => section.label);
    expect(expected).toEqual(["Bans", "Audit", "API reference"]);
    expect(await linkLabels("nav")).toEqual(expected);
  });
});

describe("shell", () => {
  it('"full" (the default): the header, its brand and theme toggle, and the side nav', async () => {
    renderApp();
    await page().findByTestId("nav", {}, LOADED);
    expect(page().getByTestId("app-ready").dataset.shell).toBe("full");
    expect(page().getByRole("banner")).toBeTruthy();
    expect(page().getByRole("button", { name: /^Theme:/ })).toBeTruthy();
    expect(page().queryAllByTestId("app-bar"), "compact bars").toHaveLength(0);
  });

  it('"tabs": the sections as tabs, with the scope picker and live badge; no brand, nav or theme toggle', async () => {
    renderApp({ config: { shell: "tabs" } });
    expect(await linkLabels("section-tabs")).toEqual(
      SECURITY_SECTIONS.map((section) => section.label),
    );
    const bar = page().getByTestId("app-bar");
    expect(within(bar).getByTestId("scope-picker")).toBeTruthy();
    expect(within(bar).getByTestId("live-status")).toBeTruthy();
    expect(page().getByTestId("app-ready").dataset.shell).toBe("tabs");
    expect(page().queryAllByRole("banner"), "headers").toHaveLength(0);
    expect(page().queryAllByTestId("nav"), "side navs").toHaveLength(0);
    expect(
      page().queryAllByRole("button", { name: /^Theme:/ }),
      "theme toggles",
    ).toHaveLength(0);
    // The screen is there, under the bar.
    await page().findByTestId("analytics", {}, LOADED);
    // A tab keeps the scope, as the side nav's links do.
    expect(
      within(page().getByTestId("section-tabs"))
        .getByRole("link", { name: "Bans" })
        .getAttribute("href"),
    ).toBe("/security/bans");
  });

  it('"tabs" keeps the operator\'s permissions: a section they lack is no tab', async () => {
    renderApp({
      path: "/?scope=global",
      config: { shell: "tabs" },
      routes: defaultRoutes({ permissions: { global: { "bans:read": true } } }),
    });
    expect(await linkLabels("section-tabs")).toEqual(["Bans", "API reference"]);
  });

  it('"none": the screen under a bar of the scope picker alone; no tabs, nav, header or live badge', async () => {
    renderApp({ config: { shell: "none" } });
    await page().findByTestId("analytics", {}, LOADED);
    const bar = page().getByTestId("app-bar");
    expect(within(bar).getByTestId("scope-picker")).toBeTruthy();
    expect(
      within(bar).queryAllByTestId("live-status"),
      "live badges",
    ).toHaveLength(0);
    expect(page().queryAllByTestId("section-tabs"), "tab bars").toHaveLength(0);
    expect(page().queryAllByTestId("nav"), "side navs").toHaveLength(0);
    expect(page().queryAllByRole("banner"), "headers").toHaveLength(0);
    expect(page().getByTestId("app-ready").dataset.shell).toBe("none");
  });

  it('"none" still shows an elevated session: the break-glass badge stays in the bar', async () => {
    window.sessionStorage.setItem(
      BREAK_GLASS_STORAGE_KEY,
      JSON.stringify({
        token: "bg-token",
        expiresAt: Date.now() + 60_000,
        header: "x-bun-security-break-glass",
      }),
    );
    try {
      renderApp({ config: { shell: "none", breakGlass: true } });
      const badge = await page().findByTestId(
        "break-glass-session",
        {},
        LOADED,
      );
      expect(page().getByTestId("app-bar").contains(badge)).toBe(true);
    } finally {
      window.sessionStorage.removeItem(BREAK_GLASS_STORAGE_KEY);
    }
  });

  it("negative control: without a session, no break-glass badge", async () => {
    renderApp({ config: { shell: "none", breakGlass: true } });
    await page().findByTestId("app-bar", {}, LOADED);
    expect(page().queryByTestId("break-glass-session")).toBeNull();
  });
});

describe("the operator badge (PR-T2)", () => {
  it("every shell names who is signed in, the operator alone", async () => {
    for (const shell of ["full", "tabs", "none"] as const) {
      const { view } = renderApp({ config: { shell } });
      const badge = await page().findByTestId("operator-badge", {}, LOADED);
      expect(badge.textContent).toBe("Operator");
      expect(badge.querySelector("[title]")?.getAttribute("title")).toBe(
        "Signed in as Operator",
      );
      view.unmount();
    }
  });

  it('while someone acts for the operator, every shell says so: "Operator (by Xavier)"', async () => {
    for (const shell of ["full", "tabs", "none"] as const) {
      const { view } = renderApp({
        config: { shell },
        routes: defaultRoutes({ realActor: { id: "xavier", name: "Xavier" } }),
      });
      const badge = await page().findByTestId("operator-badge", {}, LOADED);
      expect(badge.textContent).toBe("Operator (by Xavier)");
      expect(badge.querySelector("[title]")?.getAttribute("title")).toContain(
        "You are Xavier, acting for Operator",
      );
      view.unmount();
    }
  });

  it("a break-glass session shows its own badge alone; the control: without one, the operator's", async () => {
    window.sessionStorage.setItem(
      BREAK_GLASS_STORAGE_KEY,
      JSON.stringify({
        token: "bg-token",
        expiresAt: Date.now() + 60_000,
        header: "x-bun-security-break-glass",
      }),
    );
    try {
      const { view } = renderApp({ config: { breakGlass: true } });
      await page().findByTestId("break-glass-session", {}, LOADED);
      expect(page().queryByTestId("operator-badge")).toBeNull();
      view.unmount();
    } finally {
      window.sessionStorage.removeItem(BREAK_GLASS_STORAGE_KEY);
    }
    renderApp({ config: { breakGlass: true } });
    expect(
      (await page().findByTestId("operator-badge", {}, LOADED)).textContent,
    ).toBe("Operator");
    expect(page().queryByTestId("break-glass-session")).toBeNull();
  });
});

describe("readUiConfig: shell", () => {
  /** Reads `config` back from a page's config element. */
  function read(config: object) {
    const element = document.createElement("script");
    element.type = "application/json";
    element.id = SECURITY_UI_CONFIG_ELEMENT_ID;
    element.textContent = JSON.stringify(config);
    document.body.append(element);
    try {
      return readUiConfig(document);
    } finally {
      element.remove();
    }
  }

  it("takes a missing shell as full (an older shell), keeps a valid one, refuses a bad one", () => {
    const { shell: _chrome, ...without } = securityConfig();
    expect(read(without).shell).toBe("full");
    expect(read(securityConfig({ shell: "tabs" })).shell).toBe("tabs");
    for (const bad of [null, "side", 2]) {
      expect(() => read({ ...securityConfig(), shell: bad })).toThrow(
        '"shell" must be',
      );
    }
  });
});

describe("the brand option in each shell", () => {
  /** A brand as the server hands it on. */
  const BRAND = {
    name: "Acme",
    logo: "/brand/logo.svg",
    logoDark: null,
    homeUrl: "/",
  };

  it('"full": the brand in the header, linking home, before the title', async () => {
    renderApp({ config: { brand: BRAND } });
    await page().findByTestId("nav", {}, LOADED);
    const mark = within(page().getByRole("banner")).getByTestId("brand");
    expect(mark.getAttribute("href")).toBe("/");
    expect(mark.textContent).toBe("Acme");
    expect(mark.querySelector("img")?.getAttribute("alt")).toBe("");
  });

  it('"tabs": the brand first in the compact bar', async () => {
    renderApp({ config: { shell: "tabs", brand: BRAND } });
    await page().findByTestId("section-tabs", {}, LOADED);
    const bar = page().getByTestId("app-bar");
    expect(bar.firstElementChild).toBe(within(bar).getByTestId("brand"));
  });

  it('"none": no brand in the scope picker\'s bar', async () => {
    renderApp({ config: { shell: "none", brand: BRAND } });
    await page().findByTestId("analytics", {}, LOADED);
    expect(page().queryAllByTestId("brand"), "brands").toHaveLength(0);
  });

  it("negative control: no brand option, no brand", async () => {
    renderApp({ config: { shell: "tabs" } });
    await page().findByTestId("section-tabs", {}, LOADED);
    expect(page().queryAllByTestId("brand"), "brands").toHaveLength(0);
  });
});

describe("a section switched off with sections", () => {
  it("is left out of the nav, and its pages say it is not available here, whatever the permissions", async () => {
    renderApp({
      path: "/bans/new?scope=global",
      config: { sections: { ...allSections(), bans: false } },
    });
    const screen = await page().findByTestId("section-unavailable", {}, LOADED);
    expect(screen.textContent).toContain("Bans is turned off on this page.");
    // No "No access" naming a permission: it is the host's choice.
    expect(page().queryAllByTestId("no-access"), "no-access").toHaveLength(0);
    expect(
      within(screen)
        .getByRole("link", { name: "Go to the start page" })
        .getAttribute("href"),
    ).toContain("scope=global");
    expect(await linkLabels("nav")).not.toContain("Bans");
  });

  it("with Analytics off, the start page opens the first section left", async () => {
    renderApp({ config: { sections: { ...allSections(), analytics: false } } });
    await waitFor(
      () => expect(window.location.pathname).toBe("/security/services"),
      LOADED,
    );
    expect(await linkLabels("nav")).not.toContain("Analytics");
  });

  it("negative control: every section on is the nav as before", async () => {
    renderApp({ config: { sections: allSections() } });
    expect(await linkLabels("nav")).toEqual(
      SECURITY_SECTIONS.map((section) => section.label),
    );
  });
});

/** Every section on, as the server resolves an unset `sections`. */
function allSections(): Record<SecurityUiSectionId, boolean> {
  return Object.fromEntries(
    SECURITY_SECTIONS.map((section) => [section.id, true]),
  ) as Record<SecurityUiSectionId, boolean>;
}
