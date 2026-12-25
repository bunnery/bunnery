/**
 * Shows, while a break-glass session lasts, that every action is the
 * break-glass account's, and when the session ends (the user's decision).
 * The session is dropped when it expires (the page reloads its data then).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Badge } from "../../kit/components/Badge";
import { useSecurityClient } from "../context";
import { useText } from "../../kit/i18n";
import { LAYOUT_TEXT } from "./text";

/** See the module's description. */
export function BreakGlassBadge() {
  const api = useSecurityClient();
  const queryClient = useQueryClient();
  const t = useText(LAYOUT_TEXT);
  const [session, setSession] = useState(() => api.breakGlass.current());
  useEffect(() => api.onSessionEnded(() => setSession(null)), [api]);
  useEffect(() => {
    if (session === null) return;
    const timer = setTimeout(
      () => {
        api.breakGlass.clear();
        setSession(null);
        void queryClient.resetQueries();
      },
      Math.max(0, session.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [api, queryClient, session]);
  if (session === null) return null;
  return (
    <span data-testid="break-glass-session">
      <Badge
        tone="danger"
        title={t("breakGlassTitle")}
      >
        {t("breakGlassUntil", { until: session.expiresAt })}
      </Badge>
    </span>
  );
}
