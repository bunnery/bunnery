import { createClient } from "@bunnery/client";
import type { IdbPersisterOptions } from "@bunnery/client/persist";
import { idbPersister } from "@bunnery/client/persist";
import { observe, queries } from "@bunnery/client/query";
import { QueryClient } from "@tanstack/query-core";
import { persistQueryClient } from "@tanstack/query-persist-client-core";

interface Routes {
  "GET /api/recipes": {
    responses: { 200: { id: number; name: string }[] };
  };
}

const DAY = 24 * 60 * 60_000;

/** What one page load sets up. */
export async function loadPage(options: {
  fetch: (request: Request) => Promise<Response>;
  typesHash: string; // from the generated routes file
  // A browser's own by default; a test gives one.
  indexedDB?: IdbPersisterOptions["indexedDB"];
}) {
  const api = createClient<Routes>({
    baseUrl: "http://localhost",
    fetch: options.fetch,
  });
  const q = queries(api);
  const queryClient = new QueryClient({
    // A query dropped from memory is not saved: keep them a day.
    defaultOptions: { queries: { gcTime: DAY, staleTime: DAY } },
  });
  const [stop, restored] = persistQueryClient({
    queryClient,
    persister: idbPersister({
      indexedDB: options.indexedDB,
      throttleTime: 10,
    }),
    buster: options.typesHash,
    maxAge: DAY,
  });
  await restored;
  const recipes = observe(queryClient, q.query("/api/recipes"));
  return { queryClient, recipes, stop };
}
