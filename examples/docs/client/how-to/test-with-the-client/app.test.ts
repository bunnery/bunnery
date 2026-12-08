import { createClient } from "@kingsleyweb/bun-client";
import { expect, test } from "bun:test";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";
import { app } from "./app";

// The client calls the app in this process: no server, no port.
const api = createClient<Routes>({
  manifest,
  fetch: (request) => app.fetch(request),
});

test("finds the first to-do", async () => {
  const found = await api.get("/todos/:id", { params: { id: 1 } });
  expect(found.ok && found.data.title).toBe("Buy bread");
});

test("answers 404 for a missing to-do", async () => {
  const missing = await api.get("/todos/:id", { params: { id: 99 } });
  expect(missing.status).toBe(404);
});
