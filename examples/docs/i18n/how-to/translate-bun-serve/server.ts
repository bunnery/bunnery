import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

const i18n = createI18n({
  catalogues: [SHOP],
  messages: {
    fr: {
      "shop.hello": "Bonjour, {name} !",
      "shop.basket":
        "{count, plural, one {# article} other {# articles}} dans votre panier",
    },
  },
});

Bun.serve({
  port: 3000,
  routes: {
    "/basket": (request) => {
      // The reader's language from the browser's Accept-Language header,
      // or a "lang" cookie when it names an offered language.
      const locale = i18n.negotiate(request.headers.get("accept-language"), {
        stored: request.cookies.get("lang"),
      });
      const { t } = i18n.forLocale(locale);
      return new Response(
        `${t(SHOP.hello, { name: "Ada" })} ${t(SHOP.basket, { count: 2 })}`,
        {
          headers: {
            "content-language": locale,
            vary: "Accept-Language, Cookie",
          },
        },
      );
    },
  },
});
console.log("Listening on http://localhost:3000");
