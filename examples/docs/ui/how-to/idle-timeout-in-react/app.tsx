import { IdleTimeout, useIdleTimeout } from "@bunnery/ui/idle/embed";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";

const queryClient = new QueryClient();

// Your app. It keeps its state while the screen is locked.
function Orders() {
  const idle = useIdleTimeout();
  const [note, setNote] = useState("");
  return (
    <main>
      <h1>Orders</h1>
      <label>
        A note that survives the lock
        <input
          value={note}
          placeholder="Call the courier at 3"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <button
        type="button"
        onClick={() => void idle?.signOut()}
      >
        Sign out
      </button>
    </main>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("No #root element");
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <IdleTimeout
      apiBase="/admin/security-api"
      appName="Back office"
      who="Ada"
      queryClient={queryClient}
      onSignIn={() => location.assign("/sign-in")}
    >
      <Orders />
    </IdleTimeout>
  </QueryClientProvider>,
);
