import { BunHttpAdapter } from "@bunnery/common";

// The API, and the OpenAPI document that describes it.
const orders = { "ord-1": { id: "ord-1", total: 4200, status: "paid" } };
const openapi = {
  openapi: "3.1.0",
  info: { title: "Orders API", version: "1.0.0" },
  servers: [{ url: "/api" }],
  paths: {
    "/orders/{id}": {
      get: {
        operationId: "getOrder",
        summary: "Read one order",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": { description: "The order" },
          "404": { description: "No order has this id" },
        },
      },
    },
  },
};

const app = new BunHttpAdapter();
app.get("/api/orders/:id", (req, res) => {
  const order = Object.entries(orders).find(([id]) => id === req.params.id);
  if (order === undefined) res.status(404).json({ error: "not found" });
  else res.json(order[1]);
});
app.get("/openapi.json", (_req, res) => {
  res.json(openapi);
});

// Your React app: its bundle, and its page for every address it routes.
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });
const page = `${import.meta.dir}/index.html`;
app.get("/{*rest}", async (_req, res) => {
  await res.sendFile(page);
});

await app.listen(3000);
console.log("Open http://localhost:3000/docs");
