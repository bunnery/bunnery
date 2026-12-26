import { createClient } from "@bunnery/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

/**
 * A typed client for the app's routes, made from the map `bun run gen:client`
 * writes. `fetch` defaults to the network; a test passes the app's own
 * (`(request) => app.fetch(request)`) to run requests in process.
 */
export function createApi(
  baseUrl: string,
  fetch?: (request: Request) => Promise<Response>,
) {
  return createClient<Routes>({
    baseUrl,
    manifest,
    ...(fetch ? { fetch } : {}),
  });
}
