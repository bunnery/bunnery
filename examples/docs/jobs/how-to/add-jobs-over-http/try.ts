import { z } from "zod";

const base = "http://localhost:3000/admin/jobs/queues/jobs";
const headers = {
  authorization: "Bearer let-me-in",
  "content-type": "application/json",
};
const Added = z.object({
  added: z.boolean(),
  job: z.object({ id: z.string() }),
});
const Refusal = z.object({ code: z.string() });

async function add(body: object) {
  const response = await fetch(`${base}/jobs`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  return response.ok
    ? `${response.status}, added: ${Added.parse(answer).added}`
    : `${response.status} ${Refusal.parse(answer).code}`;
}

// Twice with the same jobId: the second adds nothing.
const welcome = {
  name: "send-welcome",
  data: { to: "ada@example.com" },
  opts: { jobId: "welcome-ada" },
};
console.log(`first: ${await add(welcome)}`);
console.log(`again: ${await add(welcome)}`);

// A defined name that is not on the list.
console.log(
  `delete-account: ${await add({ name: "delete-account", data: {} })}`,
);

// A job with the jobs it waits on, in one request.
const flow = await fetch(`${base}/flows`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    name: "build-report",
    data: { month: "2026-12" },
    children: [
      { name: "send-welcome", data: { to: "bo@example.com" } },
      { name: "send-welcome", data: { to: "cy@example.com" } },
    ],
  }),
});
const tree = z
  .object({ children: z.array(z.object({})) })
  .parse(await flow.json());
console.log(`flow: ${flow.status}, ${tree.children.length} children`);

// Without a JSON content type, as a form on another site would send it.
const form = await fetch(`${base}/jobs`, {
  method: "POST",
  headers: { authorization: headers.authorization },
  body: JSON.stringify(welcome),
});
console.log(
  `not JSON: ${form.status} ${Refusal.parse(await form.json()).code}`,
);
