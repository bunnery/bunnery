const base = "http://localhost:3000/photos";

const upload = await fetch(base, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ photo: "beach.jpg" }),
});
const { id } = (await upload.json()) as { id: string };

/** Asks for the job until it has finished. */
async function finished() {
  for (;;) {
    const answer = await fetch(`${base}/${id}`);
    const job = (await answer.json()) as { state: string };
    if (job.state === "completed") return job;
    await Bun.sleep(100);
  }
}

console.log(await finished());
