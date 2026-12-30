import { BunHttpAdapter, noopLogger } from "@bunnery/common";

// Quiet for this page; keep your logger in an app.
const app = new BunHttpAdapter(0, { logger: noopLogger });

app.enableCors({ origin: ["https://shop.example.com"] });
app.use((req, res, next) => {
  res.setHeader("X-Request-Id", crypto.randomUUID());
  next();
});

app.get("/prices", () => {
  throw new Error("the price database is down");
});

async function ask(label: string) {
  const answer = await app.fetch("/prices", {
    headers: { Origin: "https://shop.example.com" },
  });
  const allowed = answer.headers.get("Access-Control-Allow-Origin");
  const id = answer.headers.has("X-Request-Id") ? "kept" : "lost";
  const type = answer.headers.get("Content-Type");
  console.log(`${label}: ${answer.status}, allowed ${allowed}`);
  console.log(`  request id ${id}, ${type}`);
}

await ask("The default error page");

// Your own error answer, in JSON a browser app can read.
app.setErrorHandler((_err, _req, res, _next) => {
  res.status(503).json({ error: "Prices are unavailable, try again" });
});
await ask("Your error handler");
