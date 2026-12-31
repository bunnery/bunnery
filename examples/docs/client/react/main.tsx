import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Notes } from "./Notes";

const queryClient = new QueryClient();
const root = document.getElementById("root");

if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<p>Loading</p>}>
          <Notes />
        </Suspense>
      </QueryClientProvider>
    </StrictMode>,
  );
}
