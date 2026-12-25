/**
 * `./react` in a DOM (happy-dom): the provider's locale, its switch and
 * stored choice, `lang` and `dir` on the root, text that changes when a
 * machine translation arrives, rich text, StrictMode and English outside a
 * provider. happy-dom is registered before Testing Library loads, since
 * react-dom decides at load whether it has a DOM.
 */
import type { ReactNode } from "react";
import type { I18n } from "../../lib/index";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { createElement, StrictMode } from "react";
import { createI18n, defineMessages } from "../../lib/index";
import {
  I18nProvider,
  useFormat,
  useLocale,
  useText,
} from "../../lib/react/index";
import { fakeTranslator } from "../../lib/testing/index";

GlobalRegistrator.register({ url: "http://localhost/" });
const { act, cleanup, render, waitFor } =
  await import("@testing-library/react");
afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const SHOP = defineMessages("shop", {
  hello: "Hello",
  items: "{count, plural, one {# item} other {# items}}",
  terms: "Read the <link>terms</link>",
  bye: "Goodbye",
});

const instances: I18n[] = [];
afterEach(() => {
  cleanup();
  localStorage.clear();
  for (const each of instances.splice(0)) each.close();
});

function make(options: Parameters<typeof createI18n>[0] = {}): I18n {
  const i18n = createI18n({
    catalogues: [SHOP],
    locales: ["en", "fr", "ar"],
    messages: {
      fr: {
        "shop.hello": "Bonjour",
        "shop.items": "{count, plural, one {# article} other {# articles}}",
        "shop.terms": "Lisez les <link>conditions</link>",
      },
      ar: { "shop.hello": "مرحبا" },
    },
    ...options,
  });
  instances.push(i18n);
  return i18n;
}

/** What a component shows: the text, a number and the locale state. */
function Shop(): ReactNode {
  const t = useText(SHOP);
  const format = useFormat();
  const { locale, dir, locales, setLocale } = useLocale();
  return createElement(
    "div",
    null,
    createElement("p", { "data-testid": "hello" }, t("hello")),
    createElement("p", { "data-testid": "items" }, t("items", { count: 2 })),
    createElement(
      "p",
      { "data-testid": "terms" },
      t.rich("terms", {
        link: (children) => createElement("a", { href: "/terms" }, children),
      }),
    ),
    createElement("p", { "data-testid": "bye" }, t("bye")),
    createElement("p", { "data-testid": "number" }, format.number(1234.5)),
    createElement(
      "p",
      { "data-testid": "state" },
      `${locale} ${dir} ${locales.join(",")}`,
    ),
    createElement("button", { onClick: () => setLocale("fr") }, "fr"),
    createElement("button", { onClick: () => setLocale("auto") }, "auto"),
  );
}

function shown(container: HTMLElement, id: string): string {
  return container.querySelector(`[data-testid="${id}"]`)!.textContent ?? "";
}

describe("I18nProvider", () => {
  it("shows the locale it is given, with its formats and rich text", () => {
    const { container } = render(
      createElement(
        I18nProvider,
        { i18n: make(), locale: "fr" },
        createElement(Shop),
      ),
    );
    expect(shown(container, "hello")).toBe("Bonjour");
    expect(shown(container, "items")).toBe("2 articles");
    expect(shown(container, "number")).toBe(
      new Intl.NumberFormat("fr").format(1234.5),
    );
    expect(container.querySelector("a")?.textContent).toBe("conditions");
    expect(shown(container, "terms")).toBe("Lisez les conditions");
    expect(shown(container, "state")).toBe("fr ltr en,fr,ar");
  });

  it("switches on setLocale, remembers the choice, and forgets it on auto", async () => {
    const i18n = make();
    const { container, getByText } = render(
      createElement(
        I18nProvider,
        { i18n, locale: "en", storageKey: "lang" },
        createElement(Shop),
      ),
    );
    expect(shown(container, "hello")).toBe("Hello");
    await act(async () => getByText("fr").click());
    expect(shown(container, "hello")).toBe("Bonjour");
    expect(localStorage.getItem("lang")).toBe("fr");
    cleanup();
    const again = render(
      createElement(
        I18nProvider,
        { i18n, locale: "en", storageKey: "lang" },
        createElement(Shop),
      ),
    );
    expect(shown(again.container, "hello")).toBe("Bonjour");
    await act(async () => again.getByText("auto").click());
    expect(shown(again.container, "hello")).toBe("Hello");
    expect(localStorage.getItem("lang")).toBeNull();
  });

  it("follows the browser's languages without a locale, and sets lang and dir on the root", () => {
    const root = document.createElement("div");
    const languages = spyLanguages(["ar-EG", "en"]);
    try {
      const { container } = render(
        createElement(
          I18nProvider,
          { i18n: make(), root },
          createElement(Shop),
        ),
      );
      expect(shown(container, "hello")).toBe("مرحبا");
      expect(root.getAttribute("lang")).toBe("ar");
      expect(root.getAttribute("dir")).toBe("rtl");
    } finally {
      languages.restore();
    }
  });

  it("re-renders when a machine translation arrives, under StrictMode", async () => {
    const i18n = make({
      locales: ["en", "de"],
      messages: {},
      translate: fakeTranslator(),
      limits: { collectMs: 1 },
    });
    const { container } = render(
      createElement(
        StrictMode,
        null,
        createElement(
          I18nProvider,
          { i18n, locale: "de" },
          createElement(Shop),
        ),
      ),
    );
    expect(shown(container, "bye")).toBe("Goodbye");
    await waitFor(() => expect(shown(container, "bye")).toBe("de: Goodbye"));
    expect(shown(container, "hello")).toBe("de: Hello");
  });

  it("shows English outside a provider, and refuses what is not an instance", () => {
    const { container } = render(createElement(Shop));
    expect(shown(container, "hello")).toBe("Hello");
    expect(shown(container, "state")).toBe("en ltr en");
    expect(() =>
      render(createElement(I18nProvider, { i18n: {} as I18n }, null)),
    ).toThrow("I18nProvider: i18n must be an instance createI18n() made");
  });
});

/** Replaces `navigator.languages` until `restore()`. */
function spyLanguages(languages: string[]): { restore: () => void } {
  const before = Object.getOwnPropertyDescriptor(navigator, "languages");
  Object.defineProperty(navigator, "languages", {
    configurable: true,
    get: () => languages,
  });
  return {
    restore: () => {
      if (before === undefined) {
        delete (navigator as { languages?: unknown }).languages;
      } else {
        Object.defineProperty(navigator, "languages", before);
      }
    },
  };
}
