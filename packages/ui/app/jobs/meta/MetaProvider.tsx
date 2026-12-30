import { readError } from "@bunnery/contract";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { isApiError } from "../api/errors";
import { queryKeys } from "../api/queryKeys";
import { ErrorView } from "../components/ErrorView";
import { useText } from "../../kit/i18n";
import { MetaGate } from "../../kit/MetaGate";
import { useApiClient, useUiConfig } from "../context";
import { MetaContext } from "./hooks";
import { META_TEXT } from "./text";

/** Props of {@link BootstrapError}. */
export interface BootstrapErrorProps {
  /** Why the bootstrap failed. */
  error: Error;
  /** Reloads meta and permissions. */
  onRetry: () => void;
}

/** The full-page screen when `/meta` or `/meta/permissions` failed. */
export function BootstrapError({ error, onRetry }: BootstrapErrorProps) {
  const t = useText(META_TEXT);
  const config = useUiConfig();
  const status = isApiError(error) ? error.status : 0;
  const title =
    status === 401
      ? t("signInRequired")
      : status === 403
        ? t("accessDenied")
        : t("loadFailed");
  return (
    <main
      className="bootstrap-screen"
      data-testid="bootstrap-error"
    >
      <h1 className="bootstrap-title">{config.title}</h1>
      <ErrorView
        error={error}
        title={title}
        onRetry={onRetry}
      />
    </main>
  );
}

/** Props of {@link MetaProvider}. */
export interface MetaProviderProps {
  /** Rendered once meta and permissions have loaded. */
  children: ReactNode;
}

/**
 * Loads `/meta` and `/meta/permissions` before anything else renders. Every
 * screen, nav entry and button is gated on what they say; while they load a
 * spinner shows, and a failure (401/403 included) shows {@link BootstrapError}.
 */
export function MetaProvider({ children }: MetaProviderProps) {
  const t = useText(META_TEXT);
  const api = useApiClient();
  const meta = useQuery({
    queryKey: queryKeys.meta(),
    queryFn: ({ signal }) => api.getMeta(signal),
    staleTime: 60_000,
  });
  const permissions = useQuery({
    queryKey: queryKeys.permissions(),
    queryFn: ({ signal }) => api.getPermissions(undefined, signal),
    staleTime: 60_000,
  });

  const value = useMemo(
    () =>
      meta.data && permissions.data
        ? { meta: meta.data, permissions: permissions.data }
        : null,
    [meta.data, permissions.data],
  );

  return (
    <MetaGate
      value={value}
      error={meta.error ?? permissions.error}
      loadingLabel={t("loading")}
      renderError={(error) => (
        <BootstrapError
          error={readError(error)}
          onRetry={() => {
            void meta.refetch();
            void permissions.refetch();
          }}
        />
      )}
    >
      {(loaded) => <MetaContext value={loaded}>{children}</MetaContext>}
    </MetaGate>
  );
}
