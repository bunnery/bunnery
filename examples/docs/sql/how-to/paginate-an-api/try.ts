import { z } from "zod";
import { app } from "./app";

// One page, as the route answers it.
const Page = z.object({
  orders: z.array(z.string()),
  next: z.string().nullable(),
});

// Walk every page, as a client would.
let path: string | null = "/shops/ada/orders";
let first = "";
while (path) {
  const response = await app.fetch(path);
  const page = Page.parse(await response.json());
  console.log(page.orders.join(", "));
  first ||= page.next ?? "";
  path = page.next
    ? `/shops/ada/orders?cursor=${encodeURIComponent(page.next)}`
    : null;
}

// Ada's cursor, sent with another shop's list.
const other = `/shops/lin/orders?cursor=${encodeURIComponent(first)}`;
const refused = await app.fetch(other);
console.log(refused.status, await refused.text());
