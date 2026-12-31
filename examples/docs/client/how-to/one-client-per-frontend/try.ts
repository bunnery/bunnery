import { createClient } from "@bunnery/client";
import { app } from "./server";
import * as office from "./ui/backoffice.gen";
import * as shop from "./ui/customer.gen";

const baseUrl = "http://localhost";
const fetch = (request: Request) => app.fetch(request);

const customer = createClient<shop.Routes>({
  baseUrl,
  fetch,
  manifest: shop.manifest,
});
const backoffice = createClient<office.Routes>({
  baseUrl,
  fetch,
  manifest: office.manifest,
});

await backoffice.put("/api/admin/prices/:name", {
  params: { name: "rye" },
  body: { price: 480 },
});
const menu = await customer.get("/api/menu");
if (menu.ok) {
  for (const loaf of menu.data) {
    console.log(`menu: ${loaf.name} ${loaf.price}`);
  }
}

console.log("customer:", Object.keys(shop.manifest));
console.log("back office:", Object.keys(office.manifest));

// What the customer site's bundle carries.
const build = await Bun.build({
  entrypoints: ["./ui/customer.gen.ts"],
  target: "browser",
});
const [bundle] = build.outputs;
const code = bundle ? await bundle.text() : "";
console.log("admin routes in it:", code.includes("/api/admin"));
