/**
 * The kit's `onDemand` spinner label: text stays as given, and a message
 * (`{ text, key }`) is read at render in the locale shown, so the label
 * follows a change of language while the screen's code is still loading.
 * The negative control is the text form, which a change of language leaves
 * as it was.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { mountUi } = await import("../../../app/kit/mount");
const { onDemand } = await import("../../../app/kit/onDemand");
const { defineMessages } = await import("../../../app/kit/i18n");

/** A fixture's loading labels. */
const FIXTURE_LOADING = defineMessages("fixture.loading", {
  /** The fixture screen's loading label. */
  screen: "Loading the fixture",
});

/** A load that never ends, so the spinner stays. */
const pending = () => new Promise<() => null>(() => {});

/** A screen whose label is a message. */
const ByMessage = onDemand(pending, {
  text: FIXTURE_LOADING,
  key: "screen",
});
/** A screen whose label is text. */
const ByText = onDemand(pending, "Loading the fixture");

const mounted: MountedUi[] = [];
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
  cleanup();
  document.body.innerHTML = "";
});

/** Mounts the two screens, French offered beside English; `label(id)` reads a spinner's. */
function mount() {
  const host = document.createElement("section");
  document.body.append(host);
  let ui: MountedUi | undefined;
  act(() => {
    ui = mountUi({
      ui: "fixture",
      element: host,
      basePath: "/fixture",
      options: {
        locale: "en",
        locales: ["en", "fr"],
        messages: { fr: { "fixture.loading.screen": "Chargement du test" } },
      },
      render: () => ({
        node: (
          <main>
            <div data-testid="message">
              <ByMessage />
            </div>
            <div data-testid="text">
              <ByText />
            </div>
          </main>
        ),
      }),
    });
  });
  mounted.push(ui!);
  const root = host.querySelector<HTMLElement>("[data-bun-ui]")!;
  return {
    ui: ui!,
    label: (id: string) =>
      root.querySelector(`[data-testid="${id}"]`)?.textContent ?? "",
  };
}

describe("onDemand's loading label", () => {
  it("reads a message in the locale shown, and follows a change of language", async () => {
    const { ui, label } = mount();
    await waitFor(() =>
      expect(label("message")).toContain("Loading the fixture"),
    );
    act(() => ui.setLocale("fr"));
    await waitFor(() =>
      expect(label("message")).toContain("Chargement du test"),
    );
    act(() => ui.setLocale("en"));
    await waitFor(() =>
      expect(label("message")).toContain("Loading the fixture"),
    );
  });

  it("negative control: text is shown as given, whatever the language", async () => {
    const { ui, label } = mount();
    await waitFor(() => expect(label("text")).toContain("Loading the fixture"));
    act(() => ui.setLocale("fr"));
    await waitFor(() =>
      expect(label("message")).toContain("Chargement du test"),
    );
    expect(label("text")).toContain("Loading the fixture");
  });
});
