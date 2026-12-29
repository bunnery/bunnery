import { z } from "zod";

/** The app's answer to an added job. */
const Added = z.object({ id: z.string() });

const base = "http://localhost:3000/media";

const added = await fetch(`${base}/resize`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ width: 640 }),
});
const { id } = Added.parse(await added.json());

await Bun.sleep(1000); // the executor runs it
const status = await fetch(`${base}/${id}`);
console.log(await status.text());
