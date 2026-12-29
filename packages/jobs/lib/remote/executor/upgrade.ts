/**
 * Internal: the member a remote executor checks a signed opening request
 * through, for a server that upgrades it to a channel (`serveWebSocket`).
 * A `Symbol.for` key, so a server from another copy of the package still
 * reaches it. Not part of the public API: no entry exports it.
 */
export const VERIFY_UPGRADE: unique symbol = Symbol.for(
  "@bunnery/jobs.remote.verifyUpgrade",
) as never;

/** What the executor decided about an opening request. */
export type UpgradeVerdict =
  | {
      /** Signed, fresh and new. */
      readonly ok: true;
    }
  | {
      /** Refused. */
      readonly ok: false;
      /** The problem code to answer with. */
      readonly code: string;
      /** A description safe to return to the caller. */
      readonly detail: string;
    };

/** What the executor answers through {@link VERIFY_UPGRADE}. */
export type VerifyUpgrade = (request: Request) => Promise<UpgradeVerdict>;

/** The executor's check, or `undefined` for a handler that is not one. */
export function upgradeVerifier(executor: unknown): VerifyUpgrade | undefined {
  const check = (executor as { [VERIFY_UPGRADE]?: unknown } | null)?.[
    VERIFY_UPGRADE
  ];
  return typeof check === "function" ? (check as VerifyUpgrade) : undefined;
}
