import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

// The page's own instance. In a browser, fetch("/i18n/fr.json") on the
// page's own origin; the cookie goes with it.
const site = "http://localhost:3000";
const signedIn = { cookie: "session=demo-session-not-a-real-one" };

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "fr"],
  messages: {
    fr: (lang, { etag }) =>
      fetch(`${site}/i18n/${lang}.json`, {
        headers:
          etag === undefined
            ? signedIn
            : { ...signedIn, "if-none-match": etag },
      }),
  },
});

await i18n.ready("fr");
const { t } = i18n.forLocale("fr");
console.log(t(SHOP.hello, { name: "Ada" }), t(SHOP.basket, { count: 2 }));
i18n.close();
