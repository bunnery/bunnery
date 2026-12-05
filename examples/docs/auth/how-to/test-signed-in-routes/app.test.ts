import { expect, test } from "bun:test";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createApp } from "./app";
import { makeAuth } from "./auth";

// A database in memory, empty for every run.
const database = memoryAdapter({
  user: [],
  session: [],
  account: [],
  verification: [],
});
const app = createApp(makeAuth(database));

// Makes an account, signs in, and answers the cookie.
async function signIn() {
  const account = {
    name: "Ada",
    email: "ada@example.com",
    password: "correct horse battery staple",
  };
  const post = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(account),
  };
  await app.fetch("/api/auth/sign-up/email", post);
  const answer = await app.fetch("/api/auth/sign-in/email", post);
  return answer.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

test("/me turns away a stranger", async () => {
  const response = await app.fetch("/me");
  expect(response.status).toBe(401);
});

test("/me knows who is signed in", async () => {
  const cookie = await signIn();
  const response = await app.fetch("/me", {
    headers: { cookie },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    email: "ada@example.com",
  });
});
