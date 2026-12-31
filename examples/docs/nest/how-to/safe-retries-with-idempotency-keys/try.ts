import { z } from "zod";

const url = "http://localhost:3000/payments";

/** A payment, or a refusal with its code or its title. */
const Answer = z.object({
  code: z.string().optional(),
  title: z.string().optional(),
});

/** Pays as someone, with a key or without, and prints the answer. */
async function pay(who: string, amount: number, key = "") {
  const headers = new Headers({
    authorization: `Bearer token-${who}`,
    "content-type": "application/json",
  });
  if (key) headers.set("idempotency-key", key);
  const answer = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ amount }),
  });
  const replayed = answer.headers.get("idempotent-replayed");
  const text = await answer.text();
  const body = Answer.parse(JSON.parse(text));
  const said = body.code ?? body.title ?? text;
  console.log(who, answer.status, replayed ?? "-", said);
}

await pay("ada", 2500, "order-1001"); // the first try
await pay("ada", 2500, "order-1001"); // a retry
await pay("grace", 900, "order-1001"); // her own order-1001
await pay("ada", 4000, "order-1001"); // another payment
await pay("ada", 2500); // no key at all
await pay("nobody", 2500, "order-1001"); // not signed in
