import { BunHttpAdapter } from "@bunnery/common";

// Tag every answer with an ETag made from its body.
const app = new BunHttpAdapter(0, { etag: "weak" });

// Prices change a few times a day.
const prices = { bread: 250, milk: 120 };
const changedAt = new Date("2026-12-01T09:00:00Z");

app.get("/prices", (req, res) => {
  res.set("Cache-Control", "public, max-age=60");
  res.set("Last-Modified", changedAt.toUTCString());
  res.json(prices);
});

// An answer for one signed-in person: never kept by a shared cache.
app.get("/me", (req, res) => {
  res.set("Cache-Control", "private, no-cache");
  res.json({ name: "ada" });
});

// A one-time code: kept nowhere.
app.get("/code", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.setEtag(false);
  res.json({ code: "replace-me" });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
