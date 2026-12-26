import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// Knows nothing of the proxy.
const unaware = encryptedRoute(decryptor);

// The page called /v1/items, and the app gets /items.
const items = encryptedRoute(decryptor, {
  path: (req) => `/v1${req.path}`,
});

// The proxy also puts tenant=… in front of the query.
const tenant = /^tenant=\w+&?/;
const orders = encryptedRoute(decryptor, {
  path: (req) => {
    const query = req.querystring.replace(tenant, "");
    return `/v1${req.path}?${query}`;
  },
});

const app = new BunHttpAdapter();
app.get("/unaware", unaware, (req, res) => {
  res.json({ page: req.query.page });
});
app.get("/items", items, (req, res) => {
  res.json({ page: req.query.page });
});
app.get("/orders", orders, (req, res) => {
  const { page, tenant } = req.query;
  res.json({ page, tenant });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
