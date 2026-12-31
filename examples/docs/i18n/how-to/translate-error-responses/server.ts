import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { i18nMiddleware, translateProblems } from "@bunnery/i18n/http";
import { PROBLEMS } from "./problems";

const i18n = createI18n({
  catalogues: [PROBLEMS],
  messages: {
    fr: {
      "problems.NOT_FOUND": "Introuvable",
      "problems.NOT_FOUND_detail": "Il n'y a rien à {instance}",
      "problems.OUT_OF_STOCK": "Rupture de stock",
      "problems.OUT_OF_STOCK_detail": "{item} est épuisé",
    },
  },
});

const app = new BunHttpAdapter();
app.use(i18nMiddleware(i18n));
app.use(translateProblems(i18n, PROBLEMS));

// The handlers answer in English, with a code.
app.get("/orders/:id", (req, res) => {
  res.status(404).json({
    code: "NOT_FOUND",
    title: "Not found",
    detail: `Nothing is at ${req.path}`,
    instance: req.path,
  });
});
app.post("/basket", (_req, res) => {
  res.status(409).json({
    code: "OUT_OF_STOCK",
    title: "Out of stock",
    detail: "The red umbrella is sold out",
    item: "The red umbrella",
  });
});
app.get("/teapot", (_req, res) => {
  res.status(418).json({ code: "TEAPOT", title: "I'm a teapot" });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
