import { createClient } from "@bunnery/client";
import { observe, queries } from "@bunnery/client/query";
import { MutationObserver, QueryClient } from "@tanstack/query-core";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});
const q = queries(api, { manifest });
const queryClient = new QueryClient();

// Watch the list, and print it each time it changes.
const list = observe(queryClient, q.query("/notes", {}));
let shown = "";
const stop = list.subscribe(() => {
  const notes = list.getSnapshot().data ?? [];
  const marks = notes.map((n) => (n.done ? "x" : "-")).join(" ");
  if (notes.length > 0 && marks !== shown) {
    shown = marks;
    console.log("  list:", marks);
  }
});
await list.refetch();

const markDone = q.mutation("PATCH /notes/:id", {
  // How the cached list changes before the server
  // answers: the note is ticked at once.
  optimistic: {
    "GET /notes": (old, vars) =>
      old.map((note) =>
        note.id === vars.params.id ? { ...note, done: vars.body.done } : note,
      ),
  },
});

for (const id of ["1", "2"]) {
  console.log(`Tick note ${id}`);
  const change = new MutationObserver(queryClient, markDone);
  await change
    .mutate({ params: { id }, body: { done: true } })
    .then(() => console.log("  saved"))
    .catch((error: Error) => console.log(`  ${error.message}`));
}

stop();
queryClient.clear();
