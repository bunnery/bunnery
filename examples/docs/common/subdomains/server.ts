import { BunHttpAdapter } from "@bunnery/common";

// Each shop has its own subdomain: ada.bakery.test, and so on.
const shops = new Map([
  ["ada", { name: "Ada's Loaves", loaves: ["rye", "spelt"] }],
  ["mill", { name: "The Mill", loaves: ["sourdough"] }],
]);

export const app = new BunHttpAdapter();

// One fixed host first: the staff's own site.
app.domain("admin.bakery.test", (admin) => {
  admin.get("/", (_req, res) => {
    res.json({ shops: [...shops.keys()] });
  });
});

// Any other subdomain is a shop; :shop is the subdomain.
app.domain(":shop.bakery.test", (site) => {
  // Middleware gets no route params: read the subdomain.
  site.use((req, res, next) => {
    const [name = ""] = req.subdomains;
    if (shops.has(name)) return next();
    res.status(404).json({ error: "No such shop" });
  });
  site.get("/menu", (req, res) => {
    const shop = shops.get(req.params.shop);
    res.json({ shop: shop?.name, loaves: shop?.loaves });
  });
});

// The bare domain, and anything else: the public site.
app.get("/", (req, res) => {
  res.send(`Bakeries on ${req.hostname}`);
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
