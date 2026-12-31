import { z } from "zod";

const servers = ["http://localhost:3000", "http://localhost:4000"];
const key = crypto.randomUUID(); // one key for this one payment
const Answer = z.object({
  by: z.string().optional(),
  code: z.string().optional(),
});

async function pay(server: string | undefined) {
  const response = await fetch(`${server}/payments`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": key,
      "x-account": "ada",
    },
    body: JSON.stringify({ amount: 2_500 }),
  });
  const replayed = response.headers.get("idempotent-replayed");
  const body = Answer.parse(await response.json());
  const what = body.code ?? `paid by ${body.by}`;
  return `${response.status}${replayed ? " replayed" : ""}, ${what}`;
}

// The first try reaches one server, and the client gives up waiting.
const first = pay(servers[0]);
await Bun.sleep(200);
// It sends the payment again, and the balancer picks the other server.
console.log(`Retry while it runs: ${await pay(servers[1])}`);
console.log(`The first try: ${await first}`);
console.log(`Retry afterwards: ${await pay(servers[1])}`);
