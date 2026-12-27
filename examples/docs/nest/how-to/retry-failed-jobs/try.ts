import { z } from "zod";

const base = "http://localhost:3000/emails";
const Added = z.object({ id: z.string() });

/** Queues a welcome email, and returns its job's id. */
async function send(to: string): Promise<string> {
  const answer = await fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to }),
  });
  const { id } = Added.parse(await answer.json());
  return id;
}

const ada = await send("ada@example.com");
const old = await send("old@gone.example.com");
await Bun.sleep(1500); // time for both retries

for (const [who, id] of Object.entries({ ada, old })) {
  const status = await fetch(`${base}/${id}`);
  console.log(`${who}:`, await status.text());
}
const dead = await fetch(`${base}/dead`);
console.log("gave up on:", await dead.text());
