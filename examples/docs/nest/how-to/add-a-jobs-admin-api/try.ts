import { z } from "zod";

const app = "http://localhost:3000";

/** What the API answers: a refusal's code, or the queue. */
const Answer = z.object({
  code: z.string().optional(),
  paused: z.boolean().optional(),
});

/** Calls the jobs API as someone, and prints the answer. */
async function call(who: string, path: string, body?: object) {
  const answer = await fetch(`${app}/admin/jobs${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: `Bearer token-${who}`,
      "content-type": "application/json",
    },
    body: body && JSON.stringify(body),
  });
  const { code, paused } = Answer.parse(await answer.json());
  const said = code ?? `paused: ${paused}`;
  console.log(`${who} ${path}: ${answer.status} ${said}`);
}

// One of the app's own routes adds a job to the queue.
await fetch(`${app}/signups`, { method: "POST" });

await call("nobody", "/queues/emails");
await call("grace", "/queues/emails");
await call("grace", "/queues/emails/pause", {});
await call("ada", "/queues/emails/pause", {});
await call("grace", "/queues/emails");
