/**
 * The security UI's section names: the nav reads each in the language
 * shown, keyed by the section's id, and follows a change of language; the
 * English of every key is `SECURITY_SECTIONS`' `label`, the contract a
 * host's side menu reads, so the two cannot drift.
 */
import type { UiI18nConfig } from "../../../lib/kit/browser/i18n/types.ts";
import { describe, expect, it } from "bun:test";
import { SECURITY_SECTIONS } from "../../../lib/security/browser/sections";
import { SECTION_TEXT } from "../../../app/security/layout/text";
import { act, fireEvent, LOADED, page, setupDom } from "./dom";
import { renderApp } from "./renderApp";

setupDom();

/** French for two sections' names; the rest fall back to English. */
const FRENCH = {
  "security.sections.bans": "Bannissements",
  "security.sections.api": "Référence de l'API",
};

/** The page's language settings: English and French, starting in `locale`. */
function languages(locale: string): UiI18nConfig {
  return {
    option: "auto",
    locale,
    dir: "ltr",
    fallbackLocale: "en",
    locales: ["en", "fr"],
    messages: { fr: FRENCH },
    messagesPath: "/security/i18n",
  };
}

/** The nav's link names, once the app is ready. */
async function navNames(): Promise<string[]> {
  const nav = await page().findByTestId("nav", {}, LOADED);
  return [...nav.querySelectorAll("a")].map((link) => link.textContent ?? "");
}

describe("the security UI's section names", () => {
  it("have the contract's English, one message per section id", () => {
    for (const section of SECURITY_SECTIONS) {
      expect(SECTION_TEXT.messages[section.id], section.id).toBe(section.label);
    }
    expect(Object.keys(SECTION_TEXT.messages).sort()).toEqual(
      SECURITY_SECTIONS.map((section) => section.id).sort(),
    );
  });

  it("are read in the language shown, and follow a change of language", async () => {
    const { view } = renderApp({
      config: { i18n: languages("fr") },
      languages: true,
    });
    try {
      const french = await navNames();
      expect(french).toContain("Bannissements");
      expect(french).toContain("Référence de l'API");
      // A section the host left out falls back to English.
      expect(french).toContain("Audit");
      expect(french).not.toContain("Bans");

      const select = document.querySelector<HTMLSelectElement>(
        ".app-header .locale-picker-select",
      )!;
      await act(async () => {
        fireEvent.change(select, { target: { value: "en" } });
      });
      const english = await navNames();
      expect(english).toContain("Bans");
      expect(english).toContain("API reference");
      expect(english).not.toContain("Bannissements");
    } finally {
      view.unmount();
    }
  });
});
