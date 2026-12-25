import { AuthUiProvider, SignInForm, useAuthUi } from "@bunnery/ui/auth/embed";
import { createRoot } from "react-dom/client";

// Your own page: your header, your heading, and better-auth's sign-in form.
function Welcome() {
  const { status, session, signOut } = useAuthUi();
  if (status === "loading") return <p>Loading…</p>;
  if (session === null) {
    return (
      <>
        <h1>Welcome back to Acme</h1>
        <SignInForm onSignedIn={() => location.reload()} />
      </>
    );
  }
  return (
    <>
      <h1>Hello, {session.user.name}</h1>
      <button
        type="button"
        onClick={() => void signOut()}
      >
        Sign out
      </button>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <AuthUiProvider configUrl="/auth/config.json">
    <header>Acme</header>
    <main>
      <Welcome />
    </main>
  </AuthUiProvider>,
);
