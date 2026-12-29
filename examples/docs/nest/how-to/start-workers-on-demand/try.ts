import { z } from "zod";

/** The app's answer to an added job. */
const Added = z.object({ id: z.string() });

const base = "http://localhost:3000/emails";

/** Reads one of the app's answers. */
async function read(path: string): Promise<string> {
  return await (await fetch(`${base}${path}`)).text();
}

console.log("before:", await read("/workers"));

const added = await fetch(base, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ to: "ada@example.com" }),
});
const { id } = Added.parse(await added.json());

// Wait for the summoned worker to start and run the job.
let job = "";
for (let tries = 0; !job.includes("completed") && tries < 60; tries++) {
  await Bun.sleep(250);
  job = await read(`/${id}`);
}
console.log("job:", job);
console.log("while it runs:", await read("/workers"));

// The worker stops once the queue has been empty for a while.
let workers = "";
for (let tries = 0; !workers.includes(":0,") && tries < 120; tries++) {
  await Bun.sleep(250);
  workers = await read("/workers");
}
console.log("after:", workers);
