// A host React app that renders <JobsConsole> with its transport props: its
// own fetch, an encryptor, headers and a CSRF header name. What
// `07-embed/transport.ts` bundles and drives. The page keeps the URLs its
// fetch was handed on `window.traced`.
import { createEncryptor } from "@bunnery/encryption";
import { JobsConsole } from "@bunnery/ui/jobs/embed";
import { useState } from "react";
import { createRoot } from "react-dom/client";

const page = window as unknown as { publicKey: string; traced: string[] };
page.traced = [];
const encryptor = createEncryptor({ publicKeys: page.publicKey });

/** The host's fetch: records each call, then sends it as it came. */
const traced: typeof fetch = (input, init) => {
  page.traced.push(input instanceof Request ? input.url : String(input));
  return fetch(input, init);
};

export function App() {
  const [location, setLocation] = useState(window.location.pathname);
  return (
    <JobsConsole
      apiBase="/admin/jobs-api"
      basePath="/admin/jobs"
      location={location}
      onNavigate={(path) => {
        window.history.pushState(null, "", path);
        setLocation(path);
      }}
      headers={() => ({ "x-op": "ada" })}
      csrfHeader="x-host-csrf"
      fetch={traced}
      encryptor={encryptor}
    />
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root");
createRoot(root).render(<App />);
