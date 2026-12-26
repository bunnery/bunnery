// A host's page with "Confirm it's you" in its own layout: the step-up
// form alone, calling back the host once the person is confirmed.
import type { AuthLeaveDetail } from "@bunnery/ui/auth/embed";
import { AuthUiProvider, ConfirmIdentity } from "@bunnery/ui/auth/embed";
import { createRoot } from "react-dom/client";

export function mount(
  element: Element,
  configUrl: string,
  onSignedIn: (detail: AuthLeaveDetail) => void,
): void {
  createRoot(element).render(
    <AuthUiProvider configUrl={configUrl}>
      <h1>Before you go on</h1>
      <ConfirmIdentity onSignedIn={onSignedIn} />
    </AuthUiProvider>,
  );
}
