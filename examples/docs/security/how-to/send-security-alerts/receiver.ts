import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { z } from "zod";

const Alert = z.object({ kind: z.string() });

const saved = await Bun.file("alert-secret.txt").text();
const secret = saved.trim();
let last = "nothing yet";

// Whether the signature is the HMAC of "<timestamp>.<body>".
function signed(request: Request, body: string) {
  const time = request.headers.get("x-bun-security-timestamp");
  const given = request.headers.get("x-bun-security-signature");
  const hmac = createHmac("sha256", secret)
    .update(`${time}.${body}`)
    .digest("hex");
  const expected = Buffer.from(`sha256=${hmac}`);
  const actual = Buffer.from(given ?? "");
  const same = actual.length === expected.length;
  return same && timingSafeEqual(actual, expected);
}

const server = Bun.serve({
  port: 3000,
  async fetch(request) {
    if (request.method === "GET") return new Response(last);
    const body = await request.text();
    if (!signed(request, body)) {
      last = "refused: a bad signature";
      return new Response(null, { status: 401 });
    }
    const alert = Alert.parse(JSON.parse(body));
    last = `${alert.kind}, signature good`;
    console.log(`Alert: ${body}`);
    return new Response(null, { status: 204 });
  },
});

console.log(`Receiver on ${server.url}`);
