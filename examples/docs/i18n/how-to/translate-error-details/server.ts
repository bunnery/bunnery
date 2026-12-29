import { BunHttpAdapter } from "@bunnery/common";
import { createI18n, defineMessages } from "@bunnery/i18n";
import { i18nMiddleware, translateProblems } from "@bunnery/i18n/http";

// Each key is a problem's code; <code>_detail words its detail.
const PROBLEMS = defineMessages("problems", {
  ORDER_NOT_FOUND: "Order not found",
  ORDER_NOT_FOUND_detail: "No order {id} for {customer}",
});

const i18n = createI18n({
  catalogues: [PROBLEMS],
  locales: ["en", "fr"],
  messages: {
    fr: {
      "problems.ORDER_NOT_FOUND": "Commande introuvable",
      "problems.ORDER_NOT_FOUND_detail": "Aucune commande {id} pour {customer}",
    },
  },
});

const app = new BunHttpAdapter();
app.use(i18nMiddleware(i18n));
app.use(translateProblems(i18n, PROBLEMS));

app.get("/orders/:id", (req, res) => {
  const customer = "ada";
  res.status(404).json({
    title: "Order not found",
    detail: `No order ${req.params.id} for ${customer}`,
    code: "ORDER_NOT_FOUND",
    // The values the detail names, for a translation to use.
    context: { id: req.params.id, customer },
  });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
