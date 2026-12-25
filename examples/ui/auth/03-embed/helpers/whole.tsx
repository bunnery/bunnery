// Every page, in the host's own React app.
import { AuthUi } from "@bunnery/ui/auth/embed";
import { createRoot } from "react-dom/client";

export function mount(element: Element): void {
  createRoot(element).render(
    <AuthUi
      configUrl="/auth/config.json"
      location={location.pathname + location.search}
    />,
  );
}
