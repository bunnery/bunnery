import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";

const app = new BunHttpAdapter();
const prices = join(import.meta.dir, "prices.csv");

app.get("/prices.csv", async (req, res) => {
  await res.download(prices, "prices-2026.csv");
});

app.get("/receipt", (req, res) => {
  const lines = ["item,total", "bread,2.50"];
  res.attachment("reçu café.csv");
  res.type("csv").send(`${lines.join("\n")}\n`);
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
