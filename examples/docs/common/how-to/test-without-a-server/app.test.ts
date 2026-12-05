import { expect, test } from "bun:test";
import { createApp } from "./app";

test("lists the todos", async () => {
  const app = createApp();
  const response = await app.fetch("/todos");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(["Buy bread"]);
});

test("adds a todo", async () => {
  const app = createApp();
  const response = await app.fetch("/todos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Write a test" }),
  });
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual(["Buy bread", "Write a test"]);
});

test("refuses a todo with no title", async () => {
  const app = createApp();
  const response = await app.fetch("/todos", { method: "POST" });
  expect(response.status).toBe(400);
});

test("answers 404 for an unknown address", async () => {
  const app = createApp();
  const response = await app.fetch("/nowhere");
  expect(response.status).toBe(404);
});
