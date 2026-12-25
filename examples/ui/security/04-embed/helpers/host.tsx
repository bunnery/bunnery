// A host React app that renders the security UI as a component, with its
// own React and router: what `04-embed/security-console.ts` bundles and
// drives. The page keeps a log on `window.hostLog` for the example to read.
import { SecurityConsole } from "@bunnery/ui/security/embed";
import { Component, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const log = { navigations: [] as string[] };
(window as unknown as { hostLog: typeof log }).hostLog = log;

/** Catches what the console throws when it first renders. */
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
  const [location, setLocation] = useState(window.location.pathname);
  const [broken, setBroken] = useState(false);
  return (
    <>
      <button
        id="host-break"
        type="button"
        onClick={() => setBroken(true)}
      >
        Break
      </button>
      <button
        id="host-audit"
        type="button"
        onClick={() => {
          window.history.pushState(null, "", "/admin/security/audit");
          setLocation("/admin/security/audit");
        }}
      >
        Audit
      </button>
      <Boundary key={broken ? "broken" : "ok"}>
        <SecurityConsole
          apiBase="/admin/security-api"
          basePath={broken ? "" : "/admin/security"}
          shell="tabs"
          headers={() => ({ "x-op": "alice" })}
          sections={{ audit: false, agents: false }}
          theme={{ mode: "dark", dark: { accent: "#ffb347" } }}
          location={location}
          onNavigate={(path) => {
            log.navigations.push(path);
            window.history.pushState(null, "", path);
            setLocation(path);
          }}
        />
      </Boundary>
    </>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root");
createRoot(root).render(<App />);
