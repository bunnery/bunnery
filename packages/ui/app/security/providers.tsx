/**
 * The providers every screen reads: the query cache, the config, the
 * client, the idle guard (idle-timeout plan §9), the router, meta; and the
 * step-up notice. The guard sits outside the router and meta, so a page
 * loaded locked shows the lock screen and loads nothing else.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { UnauthorizedRedirect } from "@bunnery/ui/docs/embed/unauthorized";
import type { RouterHistory } from "../kit/routing";
import type { SecurityUiConfig } from "../../lib/security/browser/config.ts";
import type { SecurityClient } from "./api/client";
import { isIdleRefusal } from "./api/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import {
  createUnauthorizedRedirect,
  UnauthorizedRedirectContext,
  watchAuthFailures,
} from "@bunnery/ui/docs/embed/unauthorized";
import { ToastProvider } from "../kit/components/ToastProvider";
import { StepUpNoticeOnDemand } from "./components/StepUpNoticeOnDemand";
import { SecurityClientContext, UiConfigContext } from "./context";
import { MetaProvider } from "./meta/MetaProvider";
import { RouterProvider } from "./router";
import { IdleActivityReporter, SecurityIdle } from "./session/SecurityIdle";

/** Props of {@link AppProviders}. */
export interface AppProvidersProps {
  /** The injected configuration. */
  config: SecurityUiConfig;
  /** The API client. */
  client: SecurityClient;
  /** The query cache. */
  queryClient: QueryClient;
  /** The app. */
  children: ReactNode;
  /** Where the router reads and moves the URL (a mount's); the page's own history when absent. */
  history?: RouterHistory;
  /**
   * What an authorization failure does (a mount's, from its host's
   * `onUnauthorized`); the config's `unauthorized` redirect when absent.
   */
  unauthorized?: UnauthorizedRedirect;
  /** Mounted in a host's page (`mountSecurityUi`): the idle lock replaces the UI only, and the host owns the address bar. Default `false`. */
  embedded?: boolean;
}

/** See the module's description. */
export function AppProviders({
  config,
  client,
  queryClient,
  children,
  history,
  unauthorized: given,
  embedded = false,
}: AppProvidersProps) {
  const unauthorized = useMemo(
    () =>
      given ?? createUnauthorizedRedirect(config.unauthorized, config.basePath),
    [given, config.unauthorized, config.basePath],
  );
  // An idle-timeout refusal is the idle guard's to answer (it signs out
  // first, then uses this redirect), never the sign-in redirect's at once.
  useEffect(
    () =>
      watchAuthFailures(queryClient, {
        ...unauthorized,
        reportError: (error) =>
          isIdleRefusal(error) ? false : unauthorized.reportError(error),
      }),
    [queryClient, unauthorized],
  );
  return (
    <QueryClientProvider client={queryClient}>
      <UiConfigContext value={config}>
        <UnauthorizedRedirectContext value={unauthorized}>
          <SecurityClientContext value={client}>
            <ToastProvider>
              <SecurityIdle embedded={embedded}>
                <RouterProvider
                  basePath={config.basePath}
                  history={history}
                >
                  <IdleActivityReporter />
                  <MetaProvider>{children}</MetaProvider>
                </RouterProvider>
                <StepUpNoticeOnDemand
                  breakGlass={client.breakGlass}
                  onBreakGlassEnded={() => void queryClient.resetQueries()}
                />
              </SecurityIdle>
            </ToastProvider>
          </SecurityClientContext>
        </UnauthorizedRedirectContext>
      </UiConfigContext>
    </QueryClientProvider>
  );
}
