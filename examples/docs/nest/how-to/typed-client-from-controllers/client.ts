import { createClient } from "@bunnery/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});

const found = await api.get("/users/:id", { params: { id: 1 } });
if (found.ok) console.log("Found:", found.data.name);

const missing = await api.get("/users/:id", { params: { id: 99 } });
if (missing.status === 404) console.log("404:", missing.error.code);

const added = await api.post("/users", { body: { name: "Grace" } });
if (added.ok) console.log("Added:", added.data.id, added.data.name);
