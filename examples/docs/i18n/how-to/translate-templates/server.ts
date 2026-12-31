import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import type { I18nRequest } from "@bunnery/i18n/http";
import { i18nMiddleware } from "@bunnery/i18n/http";
import { SHOP } from "./messages";

const i18n = createI18n({
  catalogues: [SHOP],
  messages: {
    fr: {
      "shop.title": "Votre panier",
      "shop.basket":
        "{count, plural, one {# article} other {# articles}} dans votre panier",
    },
    ar: {
      "shop.title": "سلتك",
      "shop.basket":
        "{count, plural, zero {لا عناصر} one {عنصر واحد} two {عنصران} few {# عناصر} many {# عنصرًا} other {# عنصر}} في سلتك",
    },
  },
});

const app = new BunHttpAdapter();
app.set("views", join(import.meta.dir, "views"));
app.set("view engine", "ejs");

// Puts the request's locale and t in res.locals, for every template.
app.use(i18nMiddleware(i18n));

app.get("/basket", (req: I18nRequest, res) => {
  // The page's direction: "rtl" for Arabic, "ltr" for the others.
  res.render("basket", { dir: req.text?.dir ?? "ltr", count: 2 });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
