// A host's page with the docs viewer's HTTP reference in its own layout: the
// host's React, its query client and its router base, the screens from
// `@bunnery/ui/docs/embed`.
import type { SpecDocument } from "@bunnery/ui/docs/embed";
import {
  DocsUiConfigContext,
  HttpReference,
  RouterProvider,
} from "@bunnery/ui/docs/embed";
import { DEFAULT_UI_LAYOUT } from "@bunnery/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";

/** The document the page shows: one operation. */
const doc: SpecDocument = {
  openapi: "3.1.0",
  info: { title: "Orders API", version: "1.0.0" },
  paths: {
    "/orders/{id}": {
      get: {
        summary: "Read one order",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { "200": { description: "The order" } },
      },
    },
  },
};

export function mount(element: Element): void {
  createRoot(element).render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider basePath="/admin/api-docs">
        <DocsUiConfigContext
          value={{
            version: 1,
            title: "Orders API",
            basePath: "/admin/api-docs",
            assetsPath: "/admin/api-docs/assets",
            documentUrl: "/openapi.json",
            csrfHeader: null,
            extensions: [],
            theme: "system",
            layout: DEFAULT_UI_LAYOUT,
            // The host signs people in itself; the screens never redirect.
            unauthorized: null,
          }}
        >
          <h1>Orders API</h1>
          <HttpReference
            doc={doc}
            readOnly
          />
        </DocsUiConfigContext>
      </RouterProvider>
    </QueryClientProvider>,
  );
}
