// Two browser tabs, as scripts: A shows user 1, B renames it.
import { createClient } from "@bunnery/client";
import { live, observe, queries } from "@bunnery/client/query";
import { QueryClient } from "@tanstack/query-core";
import type { Routes } from "./api.gen";
import { manifest } from "./api.gen";

const baseUrl = "http://localhost:3000";

// Tab A: a query for user 1, kept live.
const apiA = createClient<Routes>({ baseUrl, manifest });
const cache = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity } },
});
const ada = queries(apiA, { manifest }).query("/users/:id", {
  params: { id: "1" },
});
const shown: string[] = [];
const changed = Promise.withResolvers<void>();
const observed = observe(cache, ada);
observed.subscribe(() => {
  const name = observed.getSnapshot().data?.name;
  if (name === undefined || shown.at(-1) === name) return;
  shown.push(name);
  console.log(`tab A shows: ${name}`);
  if (shown.length === 2) changed.resolve();
});
const stop = live(apiA, cache);
// Give tab A a moment to open its live channel.
await Bun.sleep(300);

// Tab B: another client, sharing nothing with A but the server.
const apiB = createClient<Routes>({ baseUrl, manifest });
const name = shown[0] === "Ada" ? "Ada Lovelace" : "Ada";
const renamed = await apiB.patch("/users/:id", {
  params: { id: "1" },
  body: { name },
});
console.log(`tab B renamed it: ${renamed.status}`);

await changed.promise;
stop();
cache.clear();
