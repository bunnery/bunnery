import { createClient } from "@kingsleyweb/bun-client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});

const found = await api.get("/todos/:id", { params: { id: 1 } });
if (found.ok) console.log("Found:", found.data.title);

const missing = await api.get("/todos/:id", { params: { id: 99 } });
if (missing.status === 404) console.log("404:", missing.error.error);

const added = await api.post("/todos", {
  body: { title: "Write a client" },
});
if (added.ok) console.log("Added:", added.data.id, added.data.title);
