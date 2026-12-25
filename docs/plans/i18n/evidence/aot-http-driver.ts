// Driver for `bun check --aot --explain` on `@bunnery/i18n/http`: sets the
// middleware, the routes and the problem translation up as an app does and
// serves three requests at the top level (a page, a locale's table, a
// translated error), so the check analyses their request path.
// Run from a folder without a `check` script (Bun runs the script instead):
//   sed "s#__ROOT__#$PWD#" docs/plans/i18n/evidence/aot-http-driver.ts > <scratch>/driver.ts
//   cd <scratch> && bun check --aot --explain driver.ts
import type { I18nRequest } from "__ROOT__/packages/i18n/lib/http/index";
import { BunRouter } from "__ROOT__/packages/common/lib/index";
import {
  i18nMiddleware,
  i18nRoutes,
  translateProblems,
} from "__ROOT__/packages/i18n/lib/http/index";
import { createI18n, defineMessages } from "__ROOT__/packages/i18n/lib/index";

const SHOP = defineMessages("shop", {
  items: "{count, plural, one {# item} other {# items}} in your basket",
});
const PROBLEMS = defineMessages("problems", { NOT_FOUND: "Not found" });
const i18n = createI18n({
  catalogues: [SHOP, PROBLEMS],
  locales: ["en", "fr", "pt-BR"],
  messages: {
    fr: {
      "shop.items": "{count, plural, one {# article} other {# articles}} dans votre panier",
      "problems.NOT_FOUND": "Introuvable",
    },
  },
});
const app = new BunRouter();
app.use(i18nMiddleware(i18n, { cookie: "lang" }));
app.use(translateProblems(i18n, PROBLEMS));
app.use("/i18n", i18nRoutes(i18n));
app.get("/basket", (req: I18nRequest, res) => {
  res.send(req.t!(SHOP.items, { count: 3 }));
});
app.get("/missing", (_req, res) => {
  res.status(404).json({ title: "Not found", code: "NOT_FOUND" });
});

const headers = { "accept-language": "fr-CA,fr;q=0.9,en;q=0.5", cookie: "lang=fr" };
console.log(await (await app.fetch("/basket", { headers })).text());
console.log(await (await app.fetch("/i18n/fr.json", { headers })).text());
console.log(await (await app.fetch("/missing", { headers })).text());
