/**
 * A host React app that puts one sign-in page, `<SignInForm>`, in its own
 * layout over `<AuthUiProvider>`, with a header reading `useAuthUi()`. It
 * records the moves the page hands to `onNavigate` and where `onSignedIn`
 * sends the person.
 */
import { createRoot } from "react-dom/client";
import {
  AuthUiProvider,
  SignInForm,
  useAuthUi,
} from "../../../../app/auth/embed";

/** What the test reads back. */
interface HostRecord {
  /** When this page was loaded. */
  loadedAt: number;
  /** Each move handed to `onNavigate`. */
  moves: string[];
  /** Each `onSignedIn` target, in order. */
  signedIn: string[];
}

const record: HostRecord = { loadedAt: Date.now(), moves: [], signedIn: [] };
(window as unknown as { __host: HostRecord }).__host = record;

/** The host's header: who is signed in, from `useAuthUi()`. */
export function Header() {
  const auth = useAuthUi();
  return (
    <header className="host-header">
      <nav aria-label="Host">
        <a href="/">Host home</a>
      </nav>
      <p id="who">{auth.session?.user.email ?? "nobody"}</p>
    </header>
  );
}

createRoot(document.getElementById("app")!).render(
  <AuthUiProvider
    configUrl="/auth/config.json"
    hrefs={{ signUp: "/register" }}
    onNavigate={(path) => {
      record.moves.push(path);
    }}
    onSignedIn={({ target }) => {
      record.signedIn.push(target);
    }}
  >
    <Header />
    <main className="host-main">
      <h1>Host login</h1>
      <SignInForm />
    </main>
  </AuthUiProvider>,
);
