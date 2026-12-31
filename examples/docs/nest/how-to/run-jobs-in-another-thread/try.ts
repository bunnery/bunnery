import { z } from "zod";

const base = "http://localhost:3000/photos";

const Added = z.object({ id: z.string() });
/** What the app answers about a job: its state, and its result once done. */
const Photo = z.object({
  state: z.string(),
  result: z
    .object({
      photo: z.string(),
      files: z.array(z.string()),
      ranIn: z.string(),
    })
    .nullish(),
});

const upload = await fetch(base, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ photo: "beach.jpg" }),
});
const { id } = Added.parse(await upload.json());

/** Asks for the job until it has finished. */
async function finished() {
  for (;;) {
    const answer = await fetch(`${base}/${id}`);
    const job = Photo.parse(await answer.json());
    if (job.state === "completed") return job;
    await Bun.sleep(100);
  }
}

console.log(await finished());
