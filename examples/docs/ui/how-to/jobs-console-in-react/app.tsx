import { JobsConsole } from "@bunnery/ui/jobs/embed";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { createRoot } from "react-dom/client";

const queryClient = new QueryClient();

// The current path, and a way to move: a stand-in for
// your router's useLocation() and navigate().
function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const back = () => setPath(location.pathname);
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  const go = (to: string, replace = false) => {
    if (replace) history.replaceState(null, "", to);
    else history.pushState(null, "", to);
    setPath(new URL(to, location.href).pathname);
  };
  return { path, go };
}

function App() {
  const { path, go } = usePath();
  const link = (to: string) => (event: MouseEvent) => {
    event.preventDefault();
    go(to);
  };
  return (
    <>
      <header>Acme back office</header>
      <nav>
        <a
          href="/admin"
          onClick={link("/admin")}
        >
          Home
        </a>
        <a
          href="/admin/jobs"
          onClick={link("/admin/jobs")}
        >
          Jobs
        </a>
      </nav>
      <div>
        {path.startsWith("/admin/jobs") ? (
          <JobsConsole
            apiBase="/admin/jobs-api"
            basePath="/admin/jobs"
            location={path}
            onNavigate={(to, { replace }) => go(to, replace)}
            queryClient={queryClient}
          />
        ) : (
          <p>Welcome to the back office.</p>
        )}
      </div>
    </>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("No #root element");
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>,
);
