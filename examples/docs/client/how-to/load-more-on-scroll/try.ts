import { createClient } from "@bunnery/client";
import { observe, queries } from "@bunnery/client/query";
import { QueryClient } from "@tanstack/query-core";
import { app } from "./server";

interface Routes {
  "GET /books": {
    query: { after?: number };
    responses: { 200: { items: string[]; next: number | null } };
  };
}

const api = createClient<Routes>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
});
const q = queries(api);
const queryClient = new QueryClient();

// One cache entry holds every page fetched so far.
const list = {
  ...q.infinite(
    "/books",
    {},
    { pageParam: "after", next: (last) => last.next },
  ),
  // Fresh for a minute: coming back shows the cached pages.
  staleTime: 60_000,
};
const books = observe(queryClient, list);
const stop = books.subscribe(() => {});

// What a scroll handler calls when the end comes into view.
async function loadMore() {
  const now = books.getSnapshot();
  if (!now.hasNextPage || now.isFetchingNextPage) return;
  await books.fetchNextPage();
}

function show(label: string) {
  const { data, hasNextPage } = books.getSnapshot();
  const shown = data?.pages.flatMap((page) => page.items) ?? [];
  console.log(`${label}: ${shown.join(", ")}`);
  console.log(`  more: ${hasNextPage}`);
}

await books.refetch();
show("first page");
await loadMore();
show("after a scroll");
await loadMore();
show("at the end");
await loadMore(); // nothing left: no request
stop();

// The reader comes back: every page is there, no request.
const again = observe(queryClient, list);
const leave = again.subscribe(() => {});
const pages = again.getSnapshot().data?.pages.length;
console.log(`back again: ${pages} pages from the cache`);
leave();
