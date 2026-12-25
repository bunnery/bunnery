// A host's page with one sign-in page in its own layout: the form alone.
import { AuthUiProvider, SignInForm } from "@bunnery/ui/auth/embed";
import { createRoot } from "react-dom/client";

export function mount(element: Element): void {
  createRoot(element).render(
    <AuthUiProvider
      configUrl="/auth/config.json"
      hrefs={{ signUp: "/register" }}
    >
      <h1>Welcome back</h1>
      <SignInForm onSignedIn={({ target }) => location.assign(target)} />
    </AuthUiProvider>,
  );
}
