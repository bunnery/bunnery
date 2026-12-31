import { createClient } from "@bunnery/client";
import {
  invalidateTags,
  observe,
  queries,
  tagsOfQuery,
} from "@bunnery/client/query";
import { MutationObserver, QueryClient } from "@tanstack/query-core";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});
const q = queries(api, { manifest });
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000 } },
});

// One query: a key built from the route and its params.
const note = q.query("/notes/:id", { params: { id: "1" } });
console.log("Key:", JSON.stringify(note.queryKey));

const first = await queryClient.fetchQuery(note);
console.log("Fetched:", first.title);

const cache = queryClient.getQueryCache();
const cached = cache.find({ queryKey: note.queryKey });
if (cached) {
  console.log("Tags:", tagsOfQuery(queryClient, cached));
}

// Stale again: the client sends the ETag, the server
// answers 304, and the cache keeps the same object.
const again = await queryClient.fetchQuery({
  ...note,
  staleTime: 0,
});
console.log("Same object after a 304:", again === first);

// A change: PATCH declares invalidates, so every
// observed query tagged note:1 or notes refetches.
const list = observe(queryClient, q.query("/notes", {}));
const stop = list.subscribe(() => undefined);
await list.refetch();

const rename = new MutationObserver(
  queryClient,
  q.mutation("PATCH /notes/:id"),
);
await rename.mutate({
  params: { id: "1" },
  body: { title: "Buy bread and milk" },
});
const titles = list.getSnapshot().data?.map((n) => n.title);
console.log("List after the change:", titles);

// Or invalidate by tag yourself.
await invalidateTags(queryClient, ["note:2"]);
console.log("Invalidated note:2");

stop();
queryClient.clear();
