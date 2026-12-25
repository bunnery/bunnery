/**
 * What a mounted or embedded UI tells its host for its own side menu
 * (`app/kit/hostReport.tsx`): `onLocaleChange` with the locale shown, and
 * the sections' names (`onSectionLabels`, a mount's `sectionLabels()`), once
 * after the first render and again after each change: a `setLocale()` or a
 * new `locale` prop, and a machine translation that arrives after the first
 * render. The negative controls: a UI given no section source tells nothing
 * and answers `{}`, and a callback that is not a function is refused.
 */
import type { ReactNode } from "react";
import type { EmbedOptions } from "../../../app/kit/embed";
import type { SectionLabels } from "../../../app/kit/hostReportStore";
import type { MountedUi } from "../../../lib/kit/browser/mount";
import { afterEach, describe, expect, it } from "bun:test";
import { createI18n } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { act, cleanup, render, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { mountUi } = await import("../../../app/kit/mount");
const { EmbeddedUi } = await import("../../../app/kit/embed");
const { defineMessages, useText } = await import("../../../app/kit/i18n");
const { useMemo } = await import("react");

const sectionText = defineMessages("kit.hostFixture", {
  queues: "Queues",
  workers: "Workers",
});

/** The fixture's sections, as a UI's source gives them. */
const SOURCE = {
  english: Object.freeze({ queues: "Queues", workers: "Workers" }),
  use: function useFixtureLabels(): SectionLabels {
    const t = useText(sectionText);
    return useMemo(
      () => Object.freeze({ queues: t("queues"), workers: t("workers") }),
      [t],
    );
  },
};

/** A screen showing one section's name, so the text on screen and the host's agree. */
function Screen(): ReactNode {
  const t = useText(sectionText);
  return <p data-testid="queues">{t("queues")}</p>;
}

const FR = {
  fr: {
    "kit.hostFixture.queues": "Files d'attente",
    "kit.hostFixture.workers": "Travailleurs",
  },
};

/** What the host was told, in order. */
function recorder() {
  const labels: SectionLabels[] = [];
  const locales: string[] = [];
  return {
    labels,
    locales,
    options: {
      onSectionLabels: (each: SectionLabels) => labels.push(each),
      onLocaleChange: (each: string) => locales.push(each),
    },
  };
}

const mounted: MountedUi<string>[] = [];
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
  cleanup();
  document.body.innerHTML = "";
  localStorage.clear();
});

/**
 * Mounts the fixture with `options`, with the section source unless
 * `withSource` is false, in an awaited act (its language may suspend while it
 * loads).
 */
async function mount(
  options: Parameters<typeof mountUi>[0]["options"],
  withSource = true,
): Promise<{ ui: MountedUi<string>; root: HTMLElement }> {
  const host = document.createElement("section");
  document.body.append(host);
  let ui: MountedUi<string> | undefined;
  await act(async () => {
    ui = mountUi<string>({
      ui: "fixture",
      element: host,
      basePath: "/fixture",
      options,
      ...(withSource ? { sectionLabels: SOURCE } : {}),
      render: () => ({ node: <Screen /> }),
    });
  });
  mounted.push(ui!);
  return { ui: ui!, root: host.querySelector<HTMLElement>("[data-bun-ui]")! };
}

/** The text on screen. */
function shown(root: HTMLElement): string {
  return root.querySelector('[data-testid="queues"]')?.textContent ?? "";
}

describe("a mounted UI's report to its host", () => {
  it("answers the English before it renders, then tells the labels and locale once", async () => {
    const told = recorder();
    const { ui, root } = await mount({ ...told.options });
    await waitFor(() => expect(shown(root)).toBe("Queues"));
    await waitFor(() => expect(told.labels).toHaveLength(1));
    expect(told.labels[0]).toEqual({ queues: "Queues", workers: "Workers" });
    expect(told.locales).toEqual(["en"]);
    expect(ui.sectionLabels()).toEqual({
      queues: "Queues",
      workers: "Workers",
    });
  });

  it("tells the new labels and locale after setLocale, once each, and sectionLabels() follows", async () => {
    const told = recorder();
    const { ui, root } = await mount({
      ...told.options,
      locales: ["en", "fr"],
      messages: FR,
    });
    await waitFor(() => expect(told.labels).toHaveLength(1));
    await act(async () => ui.setLocale("fr"));
    await waitFor(() => expect(shown(root)).toBe("Files d'attente"));
    await waitFor(() => expect(told.labels).toHaveLength(2));
    expect(told.labels[1]).toEqual({
      queues: "Files d'attente",
      workers: "Travailleurs",
    });
    expect(told.locales).toEqual(["en", "fr"]);
    expect(ui.sectionLabels()).toEqual(told.labels[1]!);
    // The same locale again changes nothing, so nothing is told.
    await act(async () => ui.setLocale("fr"));
    expect(told.labels).toHaveLength(2);
    expect(told.locales).toEqual(["en", "fr"]);
  });

  it("tells the labels again when a machine translation arrives after the first render", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const i18n = createI18n({
      locales: ["en", "de"],
      translate: fakeTranslator(async (request) => {
        await gate;
        return `${request.lang}: ${request.enValue}`;
      }),
    });
    const told = recorder();
    const { ui, root } = await mount({ ...told.options, i18n, locale: "de" });
    await waitFor(() => expect(shown(root)).toBe("Queues"));
    await waitFor(() => expect(told.labels).toHaveLength(1));
    expect(told.labels[0]).toEqual({ queues: "Queues", workers: "Workers" });
    await act(async () => release());
    await waitFor(() => expect(shown(root)).toBe("de: Queues"));
    await waitFor(() => expect(told.labels).toHaveLength(2));
    expect(told.labels[1]).toEqual({
      queues: "de: Queues",
      workers: "de: Workers",
    });
    // The locale did not change: it was told once.
    expect(told.locales).toEqual(["de"]);
    expect(ui.sectionLabels()).toEqual(told.labels[1]!);
  });

  it("negative control: a UI without sections tells no labels and answers {}", async () => {
    const told = recorder();
    const { ui, root } = await mount({ ...told.options }, false);
    await waitFor(() => expect(shown(root)).toBe("Queues"));
    await waitFor(() => expect(told.locales).toEqual(["en"]));
    expect(told.labels).toEqual([]);
    expect(ui.sectionLabels()).toEqual({});
  });

  it("refuses a callback that is not a function, mounting nothing", () => {
    const host = document.createElement("section");
    document.body.append(host);
    for (const name of ["onLocaleChange", "onSectionLabels"]) {
      expect(() =>
        mountUi({
          ui: "fixture",
          element: host,
          basePath: "/fixture",
          options: { [name]: "yes" } as never,
          sectionLabels: SOURCE,
          render: () => ({ node: <Screen /> }),
        }),
      ).toThrow(`mounting the fixture UI: ${name} must be a function`);
    }
    expect(host.children).toHaveLength(0);
  });
});

/** The fixture console, as `<JobsConsole>` binds the kit's embed. */
function FixtureConsole(props: EmbedOptions): ReactNode {
  return (
    <EmbeddedUi
      ui="fixture"
      name="FixtureConsole"
      basePath="/fixture"
      options={props}
      sectionLabels={SOURCE}
      render={() => ({ node: <Screen /> })}
    />
  );
}

describe("an embedded UI's report to its host", () => {
  it("tells the labels and locale after the first render, and again for a new locale prop, through the latest callbacks", async () => {
    const first = recorder();
    const later = recorder();
    let rerender: (node: ReactNode) => void = () => {};
    let container: HTMLElement | undefined;
    await act(async () => {
      const view = render(
        <FixtureConsole
          {...first.options}
          locales={["en", "fr"]}
          messages={FR}
          locale="en"
        />,
      );
      rerender = view.rerender;
      container = view.container;
    });
    const root = container!.querySelector<HTMLElement>("[data-bun-ui]")!;
    await waitFor(() => expect(first.labels).toHaveLength(1));
    expect(first.locales).toEqual(["en"]);
    await act(async () => {
      rerender(
        <FixtureConsole
          {...later.options}
          locales={["en", "fr"]}
          messages={FR}
          locale="fr"
        />,
      );
    });
    await waitFor(() => expect(shown(root)).toBe("Files d'attente"));
    await waitFor(() => expect(later.labels).toHaveLength(1));
    expect(later.labels[0]).toEqual({
      queues: "Files d'attente",
      workers: "Travailleurs",
    });
    expect(later.locales).toEqual(["fr"]);
    // The first callbacks were not called again.
    expect(first.labels).toHaveLength(1);
    expect(first.locales).toEqual(["en"]);
  });
});
