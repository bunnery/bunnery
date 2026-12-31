import { createClient } from "@bunnery/client";
import type { Routes } from "./api.gen";
import { manifest } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});

// The path, its params and the answer are typed from the controller.
const found = await api.get("/users/:id", { params: { id: "1" } });
if (found.ok) console.log(`user ${found.data.id}: ${found.data.name}`);
