import { z } from "zod";

const base = "http://localhost:3000";

const Added = z.object({ id: z.string() });
const Paid = z.object({
  state: z.string(),
  receipt: z.object({ customer: z.string(), paid: z.number() }).nullish(),
});

/** Sends JSON to the app, and reads the job's id from the answer. */
async function post(path: string, body: object) {
  const answer = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return Added.parse(await answer.json()).id;
}

const id = await post("/payments", { customer: "ada", cents: 2500 });
await post("/reports", { month: "may" });

// Ask for the payment until its job has finished.
let paid = Paid.parse(await (await fetch(`${base}/payments/${id}`)).json());
for (let i = 0; i < 40 && paid.state !== "completed"; i++) {
  await Bun.sleep(100);
  paid = Paid.parse(await (await fetch(`${base}/payments/${id}`)).json());
}
console.log("payment:", JSON.stringify(paid));

await Bun.sleep(300); // time for the report
const heard = await fetch(`${base}/heard`);
console.log("heard:", await heard.text());
