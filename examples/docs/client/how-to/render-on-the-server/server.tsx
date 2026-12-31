import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import type { DehydratedState } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { z } from "zod";
import { served } from "./api";
import { Menu } from "./Menu";
import { q } from "./queries";

function Page({
  client,
  state,
}: {
  client: QueryClient;
  state: DehydratedState;
}) {
  return (
    <QueryClientProvider client={client}>
      <HydrationBoundary state={state}>
        <Menu />
      </HydrationBoundary>
    </QueryClientProvider>
  );
}

// What the browser reads back: two lists, as dehydrate() made.
const State = z.custom<DehydratedState>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "queries" in value &&
    Array.isArray(value.queries) &&
    "mutations" in value &&
    Array.isArray(value.mutations),
);

// On the server: fetch the page's data, then render with it.
const onServer = new QueryClient();
await onServer.prefetchQuery(q.query("/api/loaves"));
const state = dehydrate(onServer);
const html = renderToString(
  <Page
    client={onServer}
    state={state}
  />,
);
// Sent with the HTML, for the browser to pick up.
const json = JSON.stringify(state).replaceAll("<", "\\u003c");
const page = `<div id="root">${html}</div>
<script id="state" type="application/json">${json}</script>`;
console.log(page.split("\n")[0]);
console.log("requests so far:", served.count);
onServer.clear();

// In the browser: a new QueryClient, filled from the state.
const sent = page.match(/<script id="state"[^>]*>(.*)<\/script>/);
const restored = State.parse(JSON.parse(sent?.[1] ?? "null"));
const inBrowser = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000 } },
});
const again = renderToString(
  <Page
    client={inBrowser}
    state={restored}
  />,
);
console.log("same HTML:", again === html);
console.log("requests after:", served.count);
inBrowser.clear();
