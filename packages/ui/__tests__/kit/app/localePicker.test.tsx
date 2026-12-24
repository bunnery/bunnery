/**
 * The language picker of a served page's header: shown only when the page
 * may choose (more than one language offered, `locale` left to `"auto"`, a
 * place to remember the choice), each language under its own name, and a
 * choice switching the page's text, `lang` and `dir` and remembered; never
 * in a mount, whose host owns the language.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type { UiI18nConfig } from "../../../lib/kit/browser/i18n/types";
import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup, fireEvent, render, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { mountUi } = await import("../../../app/kit/mount");
const { I18nProvider } = await import("../../../app/kit/i18n");
const { LocalePicker } = await import("../../../app/kit/i18n/LocalePicker");
const { autonym } = await import("../../../app/kit/i18n/autonym");

const mounted: MountedUi[] = [];
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
  cleanup();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("lang");
  document.documentElement.removeAttribute("dir");
  localStorage.clear();
});

/** A served page's language config. */
function served(overrides: Partial<UiI18nConfig> = {}): UiI18nConfig {
  return {
    option: "auto",
    locale: "en",
    dir: "ltr",
    fallbackLocale: "en",
    locales: ["en", "fr", "ar"],
    messages: {
      fr: { "kit.locale.label": "Langue" },
      ar: { "kit.locale.label": "اللغة" },
    },
    messagesPath: null,
    ...overrides,
  };
}

describe("the language picker", () => {
  it("lists each offered language in its own name, and switches the page", async () => {
    const view = render(
      <I18nProvider
        config={served()}
        storageKey="fixture:locale"
      >
        <LocalePicker />
      </I18nProvider>,
    );
    const select = await waitFor(() => view.getByRole("combobox"));
    expect(select.getAttribute("aria-label")).toBe("Language");
    const options = [...select.querySelectorAll("option")];
    expect(options.map((option) => option.value)).toEqual(["en", "fr", "ar"]);
    expect(options.map((option) => option.lang)).toEqual(["en", "fr", "ar"]);
    expect(options[1]!.textContent).toBe(autonym("fr"));
    expect(autonym("fr")).toBe("Français");

    await act(async () => {
      fireEvent.change(select, { target: { value: "ar" } });
    });
    await waitFor(() =>
      expect(view.getByRole("combobox").getAttribute("aria-label")).toBe(
        "اللغة",
      ),
    );
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
    expect(localStorage.getItem("fixture:locale")).toBe("ar");
  });

  it("is absent with one language, a fixed locale, or nowhere to remember", async () => {
    for (const [config, storageKey] of [
      [served({ locales: ["en"], messages: {} }), "fixture:locale"],
      [served({ option: "fr", locale: "fr" }), "fixture:locale"],
      [served(), undefined],
    ] as const) {
      const view = render(
        <I18nProvider
          config={config}
          storageKey={storageKey}
        >
          <p>page</p>
          <LocalePicker />
        </I18nProvider>,
      );
      await waitFor(() => expect(view.getByText("page")).toBeTruthy());
      expect(view.queryByRole("combobox")).toBeNull();
      cleanup();
    }
  });

  it("is absent from a mount, whose host owns the language", async () => {
    const element = document.createElement("div");
    document.body.append(element);
    mounted.push(
      mountUi({
        ui: "kit",
        element,
        basePath: "/kit",
        options: { locales: ["en", "fr"], messages: { fr: {} } },
        render: () => ({
          node: (
            <>
              <p>mounted</p>
              <LocalePicker />
            </>
          ),
        }),
      }),
    );
    await waitFor(() => expect(element.textContent).toContain("mounted"));
    expect(element.querySelector("select")).toBeNull();
  });

  it("names a language the engine has no name for by its tag", () => {
    expect(autonym("x-unknown")).toBe("x-unknown");
  });
});
