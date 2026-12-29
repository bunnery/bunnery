import { z } from "zod";

/** The app's answer to an added job. */
const Added = z.object({ id: z.string() });

const base = "http://localhost:3000/reports";
const key = { "x-api-key": "demo-key" };

const refused = await fetch(base, { method: "POST" });
console.log("without the key:", refused.status);

/** Adds a monthly report for customer, and returns its job's id. */
async function report(customer: string): Promise<string> {
  const response = await fetch(base, {
    method: "POST",
    headers: { ...key, "content-type": "application/json" },
    body: JSON.stringify({ customer }),
  });
  const { id } = Added.parse(await response.json());
  return id;
}

const acme = await report("acme");
const globex = await report("globex");
await Bun.sleep(500); // the worker runs both

for (const [customer, id] of [
  ["acme", acme],
  ["globex", globex],
]) {
  const status = await fetch(`${base}/${id}`, { headers: key });
  console.log(`${customer}:`, await status.text());
}
