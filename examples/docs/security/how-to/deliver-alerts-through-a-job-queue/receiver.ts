import { z } from "zod";

const Alert = z.object({ kind: z.string() });

const server = Bun.serve({
  port: 3000,
  async fetch(request) {
    const alert = Alert.parse(await request.json());
    console.log(`Received: ${alert.kind}`);
    return new Response(null, { status: 204 });
  },
});
console.log(`Receiver on ${server.url}`);
