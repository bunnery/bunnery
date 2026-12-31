import { app } from "./server";

// Ask n times from one address and list the statuses.
async function ask(
  path: string,
  n: number,
  init: RequestInit = {},
  label = path,
) {
  const from = { ...init, remoteAddress: "203.0.113.7" };
  const statuses: number[] = [];
  for (let i = 0; i < n; i++) {
    const answer = await app.fetch(path, from);
    statuses.push(answer.status);
  }
  console.log(label.padEnd(14), statuses.join(" "));
}

const post = { method: "POST" };
const ada = { headers: { "x-user": "ada" } };
const grace = { headers: { "x-user": "grace" } };

await ask("/login", 4, post);
await ask("/search", 5);
await ask("/me", 4, ada, "/me as ada");
await ask("/me", 2, grace, "/me as grace");
await ask("/health", 8);

const refused = await app.fetch("/login", {
  method: "POST",
  remoteAddress: "203.0.113.7",
});
const wait = refused.headers.get("retry-after");
console.log(refused.status, "retry after", Number(wait) > 0);
console.log(refused.headers.get("content-type"));
