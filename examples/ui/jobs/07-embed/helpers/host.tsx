// A host React app that renders the jobs UI as a component, with its own
// React, its own TanStack Query client and its own router: what
// `07-embed/jobs-console.ts` bundles and drives. The page keeps a log on
// `window.hostLog` for the example to read.
import { JobsConsole } from "@bunnery/ui/jobs/embed";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { Component, StrictMode, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

interface HostLog {
  navigations: { path: string; replace: boolean }[];
  errors: string[];
}
const log: HostLog = { navigations: [], errors: [] };
(window as unknown as { hostLog: HostLog }).hostLog = log;

const queryClient = new QueryClient();
(window as unknown as { hostQueryClient: QueryClient }).hostQueryClient =
  queryClient;

/** A query of the host's own under ["meta"], the key the UI also uses. */
export function HostMeta() {
  const meta = useQuery({
    queryKey: ["meta"],
    queryFn: async () => ({ owner: "host" }),
  });
  return <p id="host-meta">{meta.data?.owner ?? "…"}</p>;
}

/** Catches what the console throws when it first renders. */
export class Boundary extends Component<
  { children: ReactNode },
  { error?: string }
> {
  override state: { error?: string } = {};
  static getDerivedStateFromError(error: Error) {
    return { error: `${error.name}: ${error.message}` };
  }
  override componentDidCatch(error: Error) {
    log.errors.push(`${error.name}: ${error.message}`);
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
  // The host's router: the path, and what the host's own links do to it.
  const [location, setLocation] = useState(window.location.pathname);
  const [locale, setLocale] = useState("fr");
  const [shown, setShown] = useState(true);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const onPop = () => setLocation(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = (path: string) => {
    window.history.pushState(null, "", path);
    setLocation(path);
  };
  return (
    <QueryClientProvider client={queryClient}>
      <header>
        <nav aria-label="Host menu">
          <button
            id="host-queues"
            type="button"
            onClick={() => go("/admin/jobs/queues")}
          >
            Queues
          </button>
          <button
            id="host-english"
            type="button"
            onClick={() => setLocale("en")}
          >
            English
          </button>
          <button
            id="host-hide"
            type="button"
            onClick={() => setShown(false)}
          >
            Hide
          </button>
          <button
            id="host-break"
            type="button"
            onClick={() => setBroken(true)}
          >
            Break
          </button>
        </nav>
        <HostMeta />
      </header>
      <div id="console-slot">
        {shown && (
          <Boundary>
            <JobsConsole
              apiBase={broken ? "" : "/admin/jobs-api"}
              key={broken ? "broken" : "ok"}
              basePath="/admin/jobs"
              shell="tabs"
              queryClient={queryClient}
              theme={{ mode: "light", light: { accent: "#0a7d6c" } }}
              locale={locale}
              messages={{ fr: { "jobs.overview.title": "Vue d’ensemble" } }}
              location={location}
              onNavigate={(path, { replace }) => {
                log.navigations.push({ path, replace });
                if (replace) window.history.replaceState(null, "", path);
                else window.history.pushState(null, "", path);
                setLocation(path);
              }}
            />
          </Boundary>
        )}
      </div>
    </QueryClientProvider>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
