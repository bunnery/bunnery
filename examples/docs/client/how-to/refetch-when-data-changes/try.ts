import { createClient } from "@bunnery/client";
import { live, observe, queries } from "@bunnery/client/query";
import { QueryClient } from "@tanstack/query-core";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const baseUrl = "http://localhost:3000";

// Ada's page: the list of notes, kept fresh by live().
const ada = createClient<Routes>({ baseUrl, manifest });
const q = queries(ada, { manifest });
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity } },
});
const list = observe(queryClient, q.query("/notes", {}));
const marks = () =>
  (list.getSnapshot().data ?? [])
    .map((note) => (note.done ? "x" : "-"))
    .join(" ");

const stopList = list.subscribe(() => undefined);
await list.refetch();
console.log("Ada sees:", marks());

const stopLive = live(ada, queryClient);
// A page opens the channel as it loads; here, give it
// a moment before the change.
await Bun.sleep(500);

// Grace, on another computer, ticks note 1.
const grace = createClient<Routes>({ baseUrl, manifest });
const changed = new Promise<void>((resolve) => {
  list.subscribe(() => {
    if (marks().startsWith("x")) resolve();
  });
});
await grace.patch("/notes/:id", {
  params: { id: "1" },
  body: { done: true },
});
await changed;
console.log("Ada sees:", marks());

stopLive();
stopList();
queryClient.clear();
