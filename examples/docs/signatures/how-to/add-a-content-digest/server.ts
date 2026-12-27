import { verifyContentDigest } from "@bunnery/signatures/server";
import { z } from "zod";

const Order = z.object({ item: z.string(), quantity: z.number() });

const server = Bun.serve({
  port: 3000,
  async fetch(request) {
    const field = request.headers.get("content-digest");
    const body = await request.bytes();
    // True when every sha-256 or sha-512 digest matches.
    if (!field || !verifyContentDigest(field, body)) {
      const error = "the body does not match its digest";
      return Response.json({ error }, { status: 400 });
    }
    const text = new TextDecoder().decode(body);
    const received = Order.parse(JSON.parse(text));
    return Response.json({ received });
  },
});

console.log(`Listening on ${server.url}`);
