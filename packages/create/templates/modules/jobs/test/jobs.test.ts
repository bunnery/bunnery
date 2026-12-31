import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";

/** What `GET /welcome/:id` answers: the job's state and, once it has run, its result (`null` until then). */
const JobStatus = z.object({
  state: z.string(),
  result: z.object({ sentTo: z.string() }).nullable(),
});

/** What `POST /welcome` answers: the new job's id. */
const Added = z.object({ id: z.string() });

/** Reads job `id` until it has finished, for at most five seconds. */
async function finished(
  app: Awaited<ReturnType<typeof createApp>>,
  id: string,
): Promise<z.infer<typeof JobStatus>> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const status = JobStatus.parse(
      await (await app.fetch(`/welcome/${id}`)).json(),
    );
    if (
      ["completed", "failed", "dead"].includes(status.state) ||
      Date.now() > deadline
    )
      return status;
    await Bun.sleep(20);
  }
}

describe("jobs", () => {
  it("adds a welcome job, which a worker runs in the background", async () => {
    const app = await createApp();
    try {
      const added = await app.fetch("/welcome", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "ada@example.com" }),
      });
      expect(added.status).toBe(202);
      const { id } = Added.parse(await added.json());
      expect(await finished(app, id)).toMatchObject({
        state: "completed",
        result: { sentTo: "ada@example.com" },
      });
    } finally {
      await closeApp(app);
    }
  });

  it("refuses a job whose data is not valid, and answers 404 for an unknown job", async () => {
    const app = await createApp();
    try {
      const refused = await app.fetch("/welcome", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "not an address" }),
      });
      expect(refused.status).toBe(400);
      expect((await app.fetch("/welcome/no-such-job")).status).toBe(404);
    } finally {
      await closeApp(app);
    }
  });
});
