/**
 * React: `I18nProvider` above the components, `useText(catalogue)` in them.
 * Rendered here to HTML on the server, as a server-rendered page's first
 * paint would be; in a browser the same tree also follows the reader's
 * choice and text that arrives later.
 *
 * ```bash
 * bun 06-react/provider.ts
 * ```
 *
 * - `t(key, args)` takes a key of the catalogue without its namespace,
 *   typed from the English.
 * - `t.rich()` turns a message's tags into elements.
 * - Outside a provider, the hooks give the English.
 */
import { createI18n, defineMessages } from "@bunnery/i18n";
import { I18nProvider, useFormat, useText } from "@bunnery/i18n/react";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Translated text in React");

const BASKET = defineMessages("basket", {
  /** How many items are in the basket. */
  items: "{count, plural, one {# item} other {# items}}",
  /** A link to the checkout; keep the tags around the linked words. */
  checkout: "<link>Go to checkout</link>",
});

const i18n = createI18n({
  catalogues: [BASKET],
  messages: {
    fr: {
      "basket.items": "{count, plural, one {# article} other {# articles}}",
      "basket.checkout": "<link>Passer commande</link>",
    },
  },
});

function Basket({ count, total }: { count: number; total: number }) {
  const t = useText(BASKET);
  const format = useFormat();
  return h(
    "p",
    null,
    `${t("items", { count })} · ${format.number(total)} · `,
    t.rich("checkout", {
      link: (children) => h("a", { href: "/checkout" }, children),
    }),
  );
}

/* ------------------------------------------------------------------ */
step("Inside a provider, in French");

const french = renderToString(
  h(
    I18nProvider,
    { i18n, locale: "fr" },
    h(Basket, { count: 2, total: 1234.5 }),
  ),
);
show("html", french);
checkEqual(
  "the French text, number and link",
  french,
  '<p>2 articles · 1\u202F234,5 · <a href="/checkout">Passer commande</a></p>',
);

/* ------------------------------------------------------------------ */
step("Outside a provider, English");

const english = renderToString(h(Basket, { count: 1, total: 5 }));
checkEqual(
  "the English",
  english,
  '<p>1 item · 5 · <a href="/checkout">Go to checkout</a></p>',
);

i18n.close();
summary();
