/**
 * Moving through a flow: where a person goes once signed in (a checked
 * `returnTo`, else `afterSignIn`), keeping that target in the address from
 * page to page and into the links better-auth e-mails, and leaving the
 * pages for it.
 */
import type { AuthUiConfig } from "../../lib/auth/browser/config";
import type { LeaveReason } from "./context";
import { useMemo } from "react";
import { safeReturnTo } from "../../lib/auth/browser/returnTo";
import { useSearchParams } from "../kit/routing";
import { useAuth } from "./context";

/** What a page knows of the flow it is in. */
export interface Flow {
  /** The checked target, or `afterSignIn`. */
  readonly target: string;
  /** The target as given and kept (checked), or `null` when none or refused: what links carry on. */
  readonly kept: string | null;
  /** `path` (an app path) with the kept target in its query. */
  readonly withReturn: (path: string, extra?: Record<string, string>) => string;
  /** The absolute URL of an app path, for better-auth's `callbackURL` and `redirectTo`. */
  readonly absolute: (path: string) => string;
  /** Leaves the pages for `target`, the person being signed in (see {@link useLeave}). */
  readonly leave: (target: string) => void;
}

/** The checked target `value` names, or `null`. */
export function keptTarget(
  config: AuthUiConfig,
  value: string | null,
): string | null {
  if (value === null || value === "") return null;
  const fallback = "\u0000refused";
  const checked = safeReturnTo(value, {
    origin: location.origin,
    basePath: config.basePath,
    returnOrigins: config.returnOrigins,
    fallback,
  });
  return checked === fallback ? null : checked;
}

/** The flow of the page shown. */
export function useFlow(): Flow {
  const { config, leave } = useAuth();
  const params = useSearchParams();
  const raw = params.get(config.returnParam);
  return useMemo(() => {
    const kept = keptTarget(config, raw);
    const withReturn = (path: string, extra: Record<string, string> = {}) => {
      const query = new URLSearchParams(extra);
      if (kept !== null) query.set(config.returnParam, kept);
      const text = query.toString();
      return text === "" ? path : `${path}?${text}`;
    };
    return {
      target: kept ?? config.afterSignIn,
      kept,
      withReturn,
      absolute: (path: string) =>
        new URL(`${config.basePath}${path}`, location.origin).href,
      leave: (target: string) =>
        leave === undefined ? leaveFor(target) : leave(target, "signed-in"),
    };
  }, [config, raw, leave]);
}

/** Leaves the pages for `target` (a path or an allowed URL), as a full page load. */
export function leaveFor(target: string): void {
  location.assign(target);
}

/** How the pages leave: the host's `leave` when a mount or embed gave one, else {@link leaveFor}. */
export function useLeave(): (target: string, reason: LeaveReason) => void {
  const { leave } = useAuth();
  return leave ?? leaveFor;
}
