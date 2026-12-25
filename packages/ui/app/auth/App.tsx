/**
 * The sign-in pages: the router under the base path, the card frame with
 * the brand above it, and the move between pages. The pages themselves are
 * the routes `routes.tsx` lists.
 */
import type { RouterHistory } from "../kit/routing";
import type { AuthContextValue } from "./context";
import { InsideBasePath } from "../kit/InsideBasePath";
import { useLocation } from "../kit/routing";
import { AuthContext } from "./context";
import { Brand } from "./frame/Brand";
import { PageErrorBoundary } from "./frame/PageErrorBoundary";
import { PageSwap } from "./frame/PageSwap";
import { NotFound } from "./pages/NotFound";
import { RouterProvider, Routes } from "./router";
import { AUTH_ROUTES } from "./routes";

/** Props of {@link App}. */
export interface AppProps {
  /** The configuration and the client. */
  value: AuthContextValue;
  /** Where the URL is read and moved; the page's own history by default. */
  history?: RouterHistory;
  /** Inside a host's page (a mount or embed): nothing is drawn while the URL is outside the base path. */
  embedded?: boolean;
}

/** The card frame around the matched page. */
function Frame() {
  const { path, search } = useLocation();
  const key = path ?? "";
  return (
    <div className="auth-page">
      <Brand />
      <main className="auth-main">
        <PageSwap id={key}>
          <PageErrorBoundary resetKey={`${key}${search}`}>
            <Routes
              routes={AUTH_ROUTES}
              notFound={<NotFound />}
            />
          </PageErrorBoundary>
        </PageSwap>
      </main>
    </div>
  );
}

/** The app. */
export function App({ value, history, embedded = false }: AppProps) {
  return (
    <AuthContext value={value}>
      <RouterProvider
        basePath={value.config.basePath}
        {...(history === undefined ? {} : { history })}
      >
        {embedded ? (
          <InsideBasePath>
            <Frame />
          </InsideBasePath>
        ) : (
          <Frame />
        )}
      </RouterProvider>
    </AuthContext>
  );
}
