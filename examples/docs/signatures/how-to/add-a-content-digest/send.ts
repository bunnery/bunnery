import { contentDigest } from "@bunnery/signatures";
import { z } from "zod";

const url = "http://localhost:3000/orders";
const order = { item: "bread", quantity: 2 };
const body = JSON.stringify(order);

// What the server answers: the order, or why not.
const Order = z.object({ item: z.string(), quantity: z.number() });
const Reply = z.object({
  received: Order.optional(),
  error: z.string().optional(),
});

// Sends a body, with a digest when one is given.
async function post(sent: string, digest?: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (digest) headers["content-digest"] = digest;
  const init = { method: "POST", headers, body: sent };
  const response = await fetch(url, init);
  const reply = Reply.parse(await response.json());
  return [response.status, reply];
}

// The digest of the bytes you send: SHA-256 by default.
const digest = await contentDigest(body);
console.log("Content-Digest:", digest);
console.log("Matching:", ...(await post(body, digest)));

// SHA-512 works too.
const longer = await contentDigest(body, "sha-512");
console.log("SHA-512:", ...(await post(body, longer)));

// The body changed after the digest was made.
const changed = body.replace("2", "200");
console.log("Changed:", ...(await post(changed, digest)));
console.log("No digest:", ...(await post(body)));
