/**
 * The jobs app's frame under each `shell` (embedding.md §2; the user's
 * decision 2026-11-18, §12 item 7), its sections as one list (the nav reads
 * the browser contract's `JOBS_SECTIONS`, filtered by the kit's
 * `sectionsFor`, then by what the API serves), and the theme toggle applying
 * to the UI's root rather than always to `<html>`.
 */
import type { JobsApiAction } from "../../../app/jobs/api/contract";
import type { MetaDto } from "../../../app/jobs/api/types";
import { describe, expect, it } from "bun:test";
import { parseUiConfig, UiConfigError } from "../../../app/jobs/config";
import { UiConfigContext } from "../../../app/jobs/context";
import { buildNav } from "../../../app/jobs/layout/nav";
import { SECTION_TEXT } from "../../../app/jobs/layout/sectionLabel";
import { ThemeToggle } from "../../../app/jobs/layout/ThemeToggle";
import { UiRootContext } from "../../../app/kit/frame";
import type { JobsUiSections } from "../../../lib/jobs/browser/config";
import type { JobsSectionsMeta } from "../../../lib/jobs/browser/sections";
import {
  JOBS_SECTIONS,
  jobsSectionsFor,
} from "../../../lib/jobs/browser/sections";
import { sectionsFor } from "../../../lib/kit/browser/sections";
import {
  fireEvent,
  LOADED,
  page,
  render,
  setupDom,
  visit,
  within,
} from "./dom";
import { asJson, metaFixture, permissionsFixture, uiConfig } from "./fixtures";
import { renderApp } from "./renderApp";

setupDom();

/** Every action granted, the opt-in `providers.read` included. */
const ALL = permissionsFixture({ "providers.read": true });

/** The nav for `granted`, everything served (mode both, every feature). */
function nav(granted: (action: JobsApiAction) => boolean) {
  return buildNav({
    meta: metaFixture({
      features: { ...metaFixture().features, providers: true },
    }),
    sections: { manage: true, docs: true },
    can: granted,
  });
}

describe("jobsSectionsFor is the nav's rule (#881)", () => {
  const base = metaFixture();
  /** Every combination of mode, feature, socket and docs the rule reads. */
  const metas = ["jobs", "runner", "both"].flatMap((mode) =>
    [false, true].flatMap((workers) =>
      [false, true, undefined].flatMap((summonList) =>
        [false, true].flatMap((providers) =>
          [false, true].flatMap((socket) =>
            [false, true].map((docs): MetaDto => ({
              ...base,
              mode: mode as MetaDto["mode"],
              features: {
                ...base.features,
                workers,
                // Absent on an older API.
                summonList: summonList as boolean,
                providers,
              },
              websocket: socket ? base.websocket : null,
              docs: docs ? base.docs : null,
            })),
          ),
        ),
      ),
    ),
  );
  const grants: ((action: JobsApiAction) => boolean)[] = [
    (action) => ALL.actions[action] === true,
    () => false,
    (action) => action === "queues.list" || action === "docs.read",
    (action) => action !== "metrics.read" && action !== "runners.list",
  ];
  const parts = [
    { manage: true, docs: true },
    { manage: true, docs: false },
    { manage: false, docs: true },
    { manage: true, docs: true, summoning: false },
    { manage: true, docs: true, queues: false, events: false },
    { manage: true, docs: true, overview: false, runners: false },
  ];

  it("gives the nav's sections, in its order, for every mode, feature, grant and part", () => {
    let compared = 0;
    for (const meta of metas) {
      for (const can of grants) {
        for (const sections of parts) {
          expect(
            jobsSectionsFor(meta, can, sections).map(
              (section): string => section.id,
            ),
          ).toEqual(
            buildNav({ meta, sections, can }).map((item): string => item.id),
          );
          compared += 1;
        }
      }
    }
    expect(compared).toBe(3 * 2 * 3 * 2 * 2 * 2 * 4 * 6);
  });

  it("drops what the API does not serve, which sectionsFor alone keeps (the control)", () => {
    const runnerOnly: MetaDto = {
      ...base,
      mode: "runner",
      features: { ...base.features, providers: false },
      websocket: null,
      docs: null,
    };
    const can = (action: JobsApiAction) => ALL.actions[action] === true;
    expect(
      jobsSectionsFor(runnerOnly, can).map((section) => section.id),
    ).toEqual(["runners"]);
    // Permission alone links to pages this API answers with not-found.
    expect(
      sectionsFor(JOBS_SECTIONS, can).map((section) => section.id),
    ).not.toEqual(["runners"]);
  });

  it("leaves out Summoning alone with its part off (#975)", () => {
    const can = (action: JobsApiAction) => ALL.actions[action] === true;
    const listed = (sections?: Partial<JobsUiSections>) =>
      jobsSectionsFor(base, can, sections).map((section) => section.id);
    // A config from before the key, and the key unset: shown.
    expect(listed({ manage: true, docs: true })).toContain("summoning");
    expect(listed({ summoning: undefined })).toEqual(listed());
    expect(listed({ summoning: false })).toEqual(
      listed().filter((id) => id !== "summoning"),
    );
    // Part of manage: on by itself it shows nothing.
    expect(listed({ manage: false, summoning: true })).toEqual(["docs"]);
  });

  it("leaves out one screen of manage by its id, the rest of manage kept", () => {
    const can = (action: JobsApiAction) => ALL.actions[action] === true;
    const listed = (sections?: Partial<JobsUiSections>) =>
      jobsSectionsFor(base, can, sections).map((section) => section.id);
    for (const id of [
      "overview",
      "queues",
      "workers",
      "providers",
      "runners",
      "events",
    ] as const) {
      expect(listed({ [id]: false }), id).toEqual(
        listed().filter((shown) => shown !== id),
      );
      // Part of manage: on by itself, with manage off, it shows nothing.
      expect(listed({ manage: false, [id]: true }), id).toEqual(["docs"]);
    }
  });

  it("defaults every part on, and takes MetaDto as it is", () => {
    const meta: JobsSectionsMeta = metaFixture();
    const can = (action: JobsApiAction) => ALL.actions[action] === true;
    expect(jobsSectionsFor(meta, can)).toEqual(
      jobsSectionsFor(meta, can, { manage: true, docs: true }),
    );
    expect(
      jobsSectionsFor(meta, can, { docs: false }).map((section) => section.id),
    ).not.toContain("docs");
  });
});

describe("JOBS_SECTIONS is the nav's list", () => {
  it("in order, id and path, with everything granted and served", () => {
    expect(
      nav((action) => ALL.actions[action] === true).map(({ id, to }) => ({
        id,
        path: to,
      })),
    ).toEqual(JOBS_SECTIONS.map(({ id, path }) => ({ id, path })));
  });

  it("names each section in English as its label, through the nav's messages", () => {
    for (const { id, label } of JOBS_SECTIONS) {
      expect(SECTION_TEXT.messages[id], id).toBe(label);
    }
  });

  it("filtered as sectionsFor filters it, when the API serves every section", () => {
    const cases: JobsApiAction[][] = [
      ["metrics.read"],
      ["queues.list"],
      ["workers.list", "docs.read"],
      ["events.connect", "runners.list", "providers.read"],
      [],
    ];
    for (const granted of cases) {
      const can = (action: JobsApiAction) => granted.includes(action);
      expect(nav(can).map((item) => item.id)).toEqual(
        sectionsFor(JOBS_SECTIONS, can).map((section) => section.id),
      );
    }
  });

  it("Overview needs either metrics.read or queues.list (a list: any one is enough)", () => {
    const only = (action: JobsApiAction) =>
      nav((asked) => asked === action).map((item) => item.id);
    expect(only("metrics.read")).toEqual(["overview"]);
    expect(only("queues.list")).toEqual(["overview", "queues", "summoning"]);
    // Negative control: neither, no Overview.
    expect(only("workers.list")).toEqual(["workers"]);
  });
});

describe("shell", () => {
  it('"full" (the default): the header and the side nav', async () => {
    renderApp();
    const ready = await page().findByTestId("app-ready", {}, LOADED);
    expect(ready.dataset.shell).toBe("full");
    expect(page().getByRole("banner")).toBeTruthy();
    expect(page().getByRole("navigation", { name: "Sections" }).className).toBe(
      "app-nav",
    );
    expect(page().queryAllByTestId("app-bar"), "compact bars").toHaveLength(0);
  });

  it('"tabs": the top-level sections as tabs and the live badge; no brand, chips or theme toggle', async () => {
    renderApp({ config: { shell: "tabs" } });
    const tabs = await page().findByTestId("section-tabs", {}, LOADED);
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Overview",
      "Queues",
      "Workers",
      "Summoning",
      "Runners",
      "Events",
      "API docs",
    ]);
    const bar = page().getByTestId("app-bar");
    expect(within(bar).getByTestId("live-status")).toBeTruthy();
    expect(page().queryAllByRole("banner"), "headers").toHaveLength(0);
    expect(page().queryAllByLabelText("API"), "chip groups").toHaveLength(0);
    expect(
      page().queryAllByRole("button", { name: /^Theme:/ }),
      "theme toggles",
    ).toHaveLength(0);
    expect(page().getByTestId("app-ready").dataset.shell).toBe("tabs");
    // The current section's tab is current; the screen is under the bar.
    expect(
      within(tabs)
        .getByRole("link", { name: "Overview" })
        .getAttribute("aria-current"),
    ).toBe("page");
    await page().findByTestId("overview", {}, LOADED);
  });

  it('"none": the screen alone, no bar, header or nav', async () => {
    renderApp({ config: { shell: "none" } });
    await page().findByTestId("overview", {}, LOADED);
    expect(page().getByTestId("app-ready").dataset.shell).toBe("none");
    expect(page().queryAllByTestId("app-bar"), "compact bars").toHaveLength(0);
    expect(page().queryAllByRole("banner"), "headers").toHaveLength(0);
    expect(page().queryAllByRole("navigation"), "navs").toHaveLength(0);
    expect(page().getByRole("main")).toBeTruthy();
  });

  it("keeps the keyboard shortcuts in every mode: ? opens the help", async () => {
    for (const shell of ["full", "tabs", "none"] as const) {
      const { unmount } = renderApp({ config: { shell } });
      await page().findByTestId("app-ready", {}, LOADED);
      fireEvent.keyDown(document.body, { key: "?" });
      expect(
        await page().findByRole(
          "dialog",
          { name: "Keyboard shortcuts" },
          LOADED,
        ),
      ).toBeTruthy();
      unmount();
    }
  });
});

describe("the theme toggle themes the UI's root", () => {
  /** Renders the toggle alone, inside `root`'s context when given one. */
  function renderToggle(root?: HTMLElement) {
    const toggle = (
      <UiConfigContext value={uiConfig()}>
        <ThemeToggle />
      </UiConfigContext>
    );
    render(
      root ? <UiRootContext value={root}>{toggle}</UiRootContext> : toggle,
    );
  }

  it("sets data-theme on the mount element, leaving <html> alone", () => {
    const element = document.createElement("div");
    document.body.append(element);
    renderToggle(element);
    fireEvent.click(page().getByRole("button", { name: /^Theme:/ }));
    expect(element.dataset.theme).toBe("light");
    expect(
      document.documentElement.dataset.theme,
      "<html>'s theme",
    ).toBeUndefined();
  });

  it("negative control: without a mount element, the shell's root, <html>", () => {
    renderToggle();
    fireEvent.click(page().getByRole("button", { name: /^Theme:/ }));
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("parseUiConfig: shell", () => {
  it("takes a missing shell as full (an older shell), keeps a valid one, refuses a bad one", () => {
    const { shell: _chrome, ...without } = uiConfig();
    expect(parseUiConfig(asJson(without)).shell).toBe("full");
    expect(parseUiConfig(asJson(uiConfig({ shell: "none" }))).shell).toBe(
      "none",
    );
    for (const bad of [null, "Tabs", 0]) {
      expect(() =>
        parseUiConfig(asJson({ ...uiConfig(), shell: bad })),
      ).toThrow(UiConfigError);
    }
  });
});

describe("the brand option in each shell", () => {
  /** A brand with every key, as the server hands it on. */
  const BRAND = {
    name: "Acme",
    logo: "/brand/logo.svg",
    logoDark: "/brand/logo-dark.svg",
    homeUrl: "https://acme.example/",
  };

  it('"full": the logo and name before the title, linking home; each logo decorative', async () => {
    renderApp({ config: { brand: BRAND } });
    const banner = await page().findByRole("banner", {}, LOADED);
    const mark = within(banner).getByTestId("brand");
    expect(mark.tagName).toBe("A");
    expect(mark.getAttribute("href")).toBe("https://acme.example/");
    expect(mark.textContent).toBe("Acme");
    const logos = [...mark.querySelectorAll("img")];
    expect(
      logos.map((img) => [
        img.getAttribute("src"),
        img.getAttribute("alt"),
        img.dataset.scheme,
      ]),
    ).toEqual([
      ["/brand/logo.svg", "", "light"],
      ["/brand/logo-dark.svg", "", "dark"],
    ]);
    // Before the UI's own title, which still links to the overview.
    const title = within(banner).getByRole("link", { name: "Shop jobs" });
    expect(
      mark.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("without homeUrl or a dark logo: the name and one logo, no link", async () => {
    renderApp({
      config: {
        brand: { name: "Acme", logo: "/l.svg", logoDark: null, homeUrl: null },
      },
    });
    const mark = await page().findByTestId("brand", {}, LOADED);
    expect(mark.tagName).toBe("SPAN");
    const logos = [...mark.querySelectorAll("img")];
    expect(logos).toHaveLength(1);
    expect(logos[0].dataset.scheme).toBeUndefined();
  });

  it('"tabs": the brand first in the compact bar', async () => {
    renderApp({ config: { shell: "tabs", brand: BRAND } });
    const bar = await page().findByTestId("app-bar", {}, LOADED);
    expect(within(bar).getByTestId("brand").textContent).toBe("Acme");
    expect(bar.firstElementChild).toBe(within(bar).getByTestId("brand"));
  });

  it('"none": no brand, the host\'s frame carrying its own', async () => {
    renderApp({ config: { shell: "none", brand: BRAND } });
    await page().findByTestId("overview", {}, LOADED);
    expect(page().queryAllByTestId("brand"), "brands").toHaveLength(0);
  });

  it("negative control: no brand option, no brand in any shell", async () => {
    for (const shell of ["full", "tabs"] as const) {
      const { unmount } = renderApp({ config: { shell } });
      await page().findByTestId("app-ready", {}, LOADED);
      expect(
        page().queryAllByTestId("brand"),
        `brands (${shell})`,
      ).toHaveLength(0);
      unmount();
    }
  });
});

describe("parseUiConfig: brand", () => {
  it("takes a missing brand as none (an older shell), keeps a valid one, refuses a bad one", () => {
    const { brand: _brand, ...without } = uiConfig();
    expect(parseUiConfig(asJson(without)).brand).toBeNull();
    const brand = { name: "A", logo: null, logoDark: null, homeUrl: "/" };
    expect(parseUiConfig(asJson(uiConfig({ brand }))).brand).toEqual(brand);
    for (const bad of ["Acme", { name: 1 }, { name: "A", logo: 2 }]) {
      expect(() =>
        parseUiConfig(asJson({ ...uiConfig(), brand: bad })),
      ).toThrow(UiConfigError);
    }
  });
});

describe("a section switched off with sections", () => {
  it("is left out of the nav, and its pages say it is not available here", async () => {
    visit("/jobs/queues/default");
    renderApp({
      config: { sections: { manage: true, docs: true, queues: false } },
    });
    const screen = await page().findByTestId("section-unavailable", {}, LOADED);
    expect(screen.textContent).toContain("Not available here");
    expect(screen.textContent).toContain("Queues is turned off on this page.");
    expect(
      within(screen).getByRole("link", { name: "Go to the start page" }),
    ).toBeTruthy();
    const nav = page().getByRole("navigation", { name: "Sections" });
    expect(
      within(nav).queryAllByRole("link", { name: "Queues" }),
      "Queues links",
    ).toHaveLength(0);
    expect(within(nav).getByRole("link", { name: "Workers" })).toBeTruthy();
  });

  it("with manage off, a manage screen is not available; the API docs stay", async () => {
    visit("/jobs/runners");
    renderApp({ config: { sections: { manage: false, docs: true } } });
    await page().findByTestId("section-unavailable", {}, LOADED);
  });

  it("with Overview off, the start page opens the first section left", async () => {
    visit("/jobs/");
    renderApp({
      config: { sections: { manage: true, docs: true, overview: false } },
    });
    await page().findByTestId("queues-list", {}, LOADED);
    expect(window.location.pathname).toBe("/jobs/queues");
  });

  it("negative control: a path no section owns is still not found", async () => {
    visit("/jobs/nowhere");
    renderApp({
      config: { sections: { manage: true, docs: true, queues: false } },
    });
    await page().findByTestId("not-found", {}, LOADED);
    expect(page().queryAllByTestId("section-unavailable")).toHaveLength(0);
  });
});
