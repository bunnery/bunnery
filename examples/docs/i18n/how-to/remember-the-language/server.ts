import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import type { I18nRequest } from "@bunnery/i18n/http";
import { i18nMiddleware } from "@bunnery/i18n/http";
import { SHOP } from "./messages";

const LOCALES = ["en", "fr", "de"];

const i18n = createI18n({
  catalogues: [SHOP],
  locales: LOCALES,
  messages: {
    fr: { "shop.basket": "Votre panier" },
    de: { "shop.basket": "Ihr Warenkorb" },
  },
});

const app = new BunHttpAdapter();

// The "lang" cookie, when it names an offered language, wins over the
// browser's Accept-Language header.
app.use(i18nMiddleware(i18n, { cookie: "lang" }));

app.get("/basket", (req: I18nRequest, res) => {
  res.send(req.t!(SHOP.basket));
});

// The language picker posts here: /language?lang=fr, or lang=auto to
// forget the choice and follow the browser again.
app.post("/language", (req, res) => {
  const lang = String(req.query.lang ?? "");
  if (lang === "auto") {
    res.clearCookie("lang").sendStatus(204);
  } else if (LOCALES.includes(lang)) {
    const year = 365 * 24 * 60 * 60 * 1000;
    res.cookie("lang", lang, { maxAge: year, sameSite: "lax" }).sendStatus(204);
  } else {
    res.status(400).send(`not offered: ${lang}`);
  }
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
