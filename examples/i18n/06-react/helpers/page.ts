/**
 * The page `06-react/in-the-browser.ts` bundles: a React app with a
 * language picker, its French loaded from the server's `i18nRoutes` the way
 * a page keeps a translator's key on the server.
 */
import { createI18n } from "@bunnery/i18n";
import { I18nProvider, useLocale, useText } from "@bunnery/i18n/react";
import { createElement as h } from "react";
import type { ChangeEvent } from "react";
import { createRoot } from "react-dom/client";
import { BASKET } from "./messages";

/** The few DOM members the page uses, so the project needs no DOM types. */
interface PageDocument {
  documentElement: { setAttribute: (name: string, value: string) => void };
  getElementById: (id: string) => unknown;
}
const page = globalThis as unknown as { document: PageDocument };

const i18n = createI18n({
  catalogues: [BASKET],
  locales: ["en", "fr", "de", "ar"],
  messages: {
    de: {
      "basket.items": "{count, plural, one {# Artikel} other {# Artikel}}",
      "basket.language": "Sprache",
    },
    ar: { "basket.language": "اللغة" },
    // Loaded from the server, with its ETag sent back on a reload.
    fr: (lang, { etag }) =>
      fetch(`/i18n/${lang}.json`, {
        headers: etag === undefined ? {} : { "if-none-match": etag },
      }),
  },
});

function Basket() {
  const t = useText(BASKET);
  return h("p", { id: "items" }, t("items", { count: 2 }));
}

function Picker() {
  const t = useText(BASKET);
  const { locale, locales, setLocale } = useLocale();
  return h(
    "label",
    null,
    t("language"),
    h(
      "select",
      {
        id: "picker",
        value: locale,
        onChange: (event: ChangeEvent<{ value: string }>) =>
          setLocale(event.target.value),
      },
      ...locales.map((tag) => h("option", { key: tag, value: tag }, tag)),
      h("option", { key: "auto", value: "auto" }, "auto"),
    ),
  );
}

createRoot(page.document.getElementById("app") as never).render(
  h(
    I18nProvider,
    {
      i18n,
      locale: "fr",
      storageKey: "lang",
      root: page.document.documentElement,
    },
    h(Basket),
    h(Picker),
  ),
);
