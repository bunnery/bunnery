import { createClient } from "@bunnery/client";
import { queries } from "@bunnery/client/query";
import { createApiHooks } from "@bunnery/client/react";
import { api } from "./api";

interface Routes {
  "GET /api/loaves": {
    responses: { 200: { name: string; price: number }[] };
  };
}

const client = createClient<Routes>({
  baseUrl: "http://localhost",
  fetch: (request) => api.fetch(request),
});
export const q = queries(client);
export const { useApi } = createApiHooks(q);
