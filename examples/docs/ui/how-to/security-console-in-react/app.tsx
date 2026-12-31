import { SecurityConsole } from "@bunnery/ui/security/embed";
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

// Your colours, by token: one set for each scheme.
const theme = {
  mode: "system",
  light: { accent: "#0f766e", focus: "#0f766e" },
  dark: { accent: "#2dd4bf", accentContrast: "#04201c" },
} as const;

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
          href="/admin/security"
          onClick={link("/admin/security")}
        >
          Security
        </a>
      </nav>
      <div>
        {path.startsWith("/admin/security") ? (
          <SecurityConsole
            apiBase="/admin/security-api"
            basePath="/admin/security"
            location={path}
            onNavigate={(to, { replace }) => go(to, replace)}
            queryClient={queryClient}
            // Screens this app does not use leave the menu.
            sections={{ partners: false, agents: false }}
            shell="tabs"
            theme={theme}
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
