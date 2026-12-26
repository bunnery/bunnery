import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Suspense } from "react";
import { prerender } from "react-dom/static";
import { Notes } from "./Notes";

// Renders the component in Bun, waiting for its data,
// to check it before you open a browser.
const queryClient = new QueryClient();
const { prelude } = await prerender(
  <QueryClientProvider client={queryClient}>
    <Suspense fallback={<p>Loading</p>}>
      <Notes />
    </Suspense>
  </QueryClientProvider>,
);
console.log(await new Response(prelude).text());
queryClient.clear();
