import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { i18nRoutes } from "@bunnery/i18n/http";
import { SHOP } from "./messages";

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "fr"],
  messages: {
    fr: {
      "shop.hello": "Bonjour, {name} !",
      "shop.basket":
        "{count, plural, one {# article} other {# articles}} dans votre panier",
    },
  },
});

const app = new BunHttpAdapter();

// GET /i18n/fr.json answers the French, to signed-in visitors only.
app.use(
  "/i18n",
  i18nRoutes(i18n, {
    authorize: (req) => req.cookies?.session !== undefined,
  }),
);

await app.listen(3000);
console.log("Listening on http://localhost:3000");
