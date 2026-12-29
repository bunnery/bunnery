// The frontend's client. `import type` is erased when it is
// bundled, so none of the server's code reaches the browser.
import { createClient } from "@bunnery/client";
import type { RoutesOf } from "@bunnery/common";
import type { bakery } from "./server";

export type Routes = RoutesOf<typeof bakery>;

export function bakeryClient(
  baseUrl: string,
  fetch?: (request: Request) => Promise<Response>,
) {
  return createClient<Routes>({ baseUrl, fetch });
}
