import { createClient } from "@bunnery/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});

// A type error until the watcher has added the route.
const counted = await api.get("/todos/count");
if (counted.ok) console.log("Todos:", counted.data.count);
