// The same page, able to draw a CAPTCHA: @bunnery/security's browser entry,
// imported only when a form needs it.
import { AuthUiProvider, SignInForm } from "@bunnery/ui/auth/embed";
import { createRoot } from "react-dom/client";

export function mount(element: Element): void {
  createRoot(element).render(
    <AuthUiProvider
      configUrl="/auth/config.json"
      captcha={() => import("@bunnery/security/challenge/browser")}
    >
      <h1>Welcome back</h1>
      <SignInForm onSignedIn={({ target }) => location.assign(target)} />
    </AuthUiProvider>,
  );
}
