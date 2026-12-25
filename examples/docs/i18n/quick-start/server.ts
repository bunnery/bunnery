import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import type { I18nRequest } from "@bunnery/i18n/http";
import { i18nMiddleware } from "@bunnery/i18n/http";
import { SHOP } from "./messages";

const i18n = createI18n({
  catalogues: [SHOP],
  messages: { fr: await Bun.file("locales/fr.json").text() },
});

const app = new BunHttpAdapter();

// Chooses each request's language from its Accept-Language header.
app.use(i18nMiddleware(i18n));

app.get("/basket", (req: I18nRequest, res) => {
  const t = req.t!;
  res.send(`${t(SHOP.hello, { name: "Ada" })} ${t(SHOP.basket, { count: 3 })}`);
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
