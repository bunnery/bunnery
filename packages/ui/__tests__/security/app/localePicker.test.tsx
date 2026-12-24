/**
 * The language picker in the security UI's own header: there, beside the theme
 * toggle, when the page offers more than one language and reads the
 * reader's; absent when it offers one, or when the language is fixed.
 */
import type { UiI18nConfig } from "../../../lib/kit/browser/i18n/types.ts";
import { describe, expect, it } from "bun:test";
import { LOADED, page, setupDom } from "./dom";
import { renderApp } from "./renderApp";

setupDom();

/** The page's language settings, offering `locales`. */
function languages(locales: readonly string[], option = "auto"): UiI18nConfig {
  return {
    option,
    locale: "en",
    dir: "ltr",
    fallbackLocale: "en",
    locales,
    messages: {},
    messagesPath: "/security/i18n",
  };
}

/** The header's language picker, once the app is ready. */
async function picker(): Promise<HTMLSelectElement | null> {
  await page().findByTestId("app-ready", {}, LOADED);
  return document.querySelector<HTMLSelectElement>(
    ".app-header .locale-picker-select",
  );
}

/** Renders the app inside the language provider. */
function renderSecurity(i18n: UiI18nConfig): { unmount: () => void } {
  const { view } = renderApp({ config: { i18n }, languages: true });
  return view;
}

describe("the security UI's language picker", () => {
  it("is in the header beside the theme toggle when two languages are offered", async () => {
    const { unmount } = renderSecurity(languages(["en", "en-XA"]));
    try {
      const select = await picker();
      expect(select, "the picker").not.toBeNull();
      expect([...select!.options].map((option) => option.value)).toEqual([
        "en",
        "en-XA",
      ]);
      expect(select!.value).toBe("en");
    } finally {
      unmount();
    }
  });

  it("is absent with one language, or a fixed one", async () => {
    for (const config of [
      languages(["en"]),
      languages(["en", "en-XA"], "en"),
    ]) {
      const { unmount } = renderSecurity(config);
      try {
        expect(await picker(), config.option).toBeNull();
      } finally {
        unmount();
      }
    }
  });
});
