import type { DocsUiConfig } from "@bunnery/ui/docs/browser";
import { DEFAULT_UI_LAYOUT } from "@bunnery/ui";
import {
  DocsUiConfigContext,
  HttpReference,
  RouterProvider,
} from "@bunnery/ui/docs/embed";
import { Navigate, Routes } from "@bunnery/ui/docs/embed/router";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { z } from "zod";

// What the screens need to know about where they are.
const config: DocsUiConfig = {
  version: 1,
  title: "Orders API",
  basePath: "/docs",
  assetsPath: "/public",
  documentUrl: "/openapi.json",
  csrfHeader: null,
  extensions: [],
  theme: "system",
  layout: DEFAULT_UI_LAYOUT,
  // Your app signs people in; the screens never redirect.
  unauthorized: null,
};

// An OpenAPI document: checked for its marker, the rest kept as JSON.
const OpenApi = z
  .object({
    openapi: z.string(),
    info: z.object({ title: z.string() }),
  })
  .catchall(z.json());

function Reference() {
  const document = useQuery({
    queryKey: ["openapi"],
    queryFn: async () =>
      OpenApi.parse(await (await fetch("/openapi.json")).json()),
  });
  if (document.isPending) return <p>Loading the reference…</p>;
  if (document.isError) return <p>The reference could not be read.</p>;
  return <HttpReference doc={document.data} />;
}

// Your app's own query client, shared with the reference.
const queryClient = new QueryClient();

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <header>
        <a href="/">Acme back office</a>
      </header>
      <main>
        <RouterProvider basePath="/docs">
          <DocsUiConfigContext value={config}>
            {/* The reference reads the operation from the address. */}
            <Routes
              routes={[
                { path: "/http/:operationId", element: <Reference /> },
                { path: "/http", element: <Reference /> },
                {
                  path: "/",
                  element: (
                    <Navigate
                      to="/http"
                      replace
                    />
                  ),
                },
              ]}
              notFound={<p>No page here.</p>}
            />
          </DocsUiConfigContext>
        </RouterProvider>
      </main>
    </QueryClientProvider>
  );
}

const root = document.getElementById("root");
if (root !== null) createRoot(root).render(<App />);
