// A host React 19 app wrapped in `<IdleTimeout>`, with its own TanStack
// Query client: what `02-embed/idle-timeout-component.ts` bundles and
// drives. The page keeps a log on `window.hostLog` for the example to read.
import { IdleTimeout, useIdleTimeout } from "@bunnery/ui/idle/embed";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { Component, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const log = { covered: [] as boolean[], signedOut: 0, renders: 0, fetches: 0 };
(window as unknown as { hostLog: typeof log }).hostLog = log;
const queryClient = new QueryClient();
(window as unknown as { hostQueryClient: QueryClient }).hostQueryClient =
  queryClient;

/** The host's own screen: a cached query, and what the hook says. */
export function Orders() {
  log.renders += 1;
  const orders = useQuery({
    queryKey: ["orders"],
    queryFn: async () => {
      log.fetches += 1;
      return ["order-1", "order-2"];
    },
  });
  const idle = useIdleTimeout();
  return (
    <main id="app">
      <h1>Orders</h1>
      <p id="orders">{orders.data?.join(", ") ?? "…"}</p>
      <p id="covered">{idle === null ? "no timeout" : String(idle.covered)}</p>
      <button
        id="host-locked"
        type="button"
        onClick={() => idle?.refused("locked")}
      >
        API said locked
      </button>
      <button
        id="host-sign-out"
        type="button"
        onClick={() => void idle?.signOut()}
      >
        Sign out
      </button>
    </main>
  );
}

/** Catches what the timeout throws when it first renders. */
export class Boundary extends Component<
  { children: ReactNode },
  { error?: string }
> {
  override state: { error?: string } = {};
  static getDerivedStateFromError(error: Error) {
    return { error: `${error.name}: ${error.message}` };
  }
  override render() {
    return this.state.error === undefined ? (
      this.props.children
    ) : (
      <p id="caught">{this.state.error}</p>
    );
  }
}

export function App() {
  const [broken, setBroken] = useState(false);
  return (
    <QueryClientProvider client={queryClient}>
      <button
        id="host-break"
        type="button"
        onClick={() => setBroken(true)}
      >
        Break
      </button>
      <Boundary key={String(broken)}>
        <IdleTimeout
          apiBase="/admin/security-api"
          appName="Back office"
          headers={() => ({ "x-op": "alice" })}
          queryClient={broken ? ({} as QueryClient) : queryClient}
          theme={{ mode: "light", light: { accent: "#7b3fa0" } }}
          onCoveredChange={(out) => log.covered.push(out)}
          onSignedOut={() => {
            log.signedOut += 1;
          }}
        >
          <Orders />
        </IdleTimeout>
      </Boundary>
    </QueryClientProvider>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root");
createRoot(root).render(<App />);
