/**
 * Internal: the member a remote executor checks a signed opening request
 * through, for a server that upgrades it to a channel (`serveWebSocket`).
 * A `Symbol.for` key, so a server from another copy of the package still
 * reaches it. Not part of the public API: no entry exports it.
 */
export const VERIFY_UPGRADE: unique symbol = Symbol.for(
  "@bunnery/jobs.remote.verifyUpgrade",
);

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

/** Reads what an executor's check answered: a verdict, or a refusal for anything else. */
export function readUpgradeVerdict(value: unknown): UpgradeVerdict {
  if (typeof value === "object" && value !== null && "ok" in value) {
    if (value.ok === true) {
      return { ok: true };
    }
    if (
      value.ok === false &&
      "code" in value &&
      typeof value.code === "string" &&
      "detail" in value &&
      typeof value.detail === "string"
    ) {
      return { ok: false, code: value.code, detail: value.detail };
    }
  }
  return {
    ok: false,
    code: "INTERNAL",
    detail: "The executor's upgrade check answered no verdict",
  };
}

/**
 * The executor's check, or `undefined` for a handler that is not one. The
 * executor may come from another copy of the package, so its answer is read,
 * not trusted.
 */
export function upgradeVerifier<THandler>(
  executor: THandler,
): VerifyUpgrade | undefined {
  if (typeof executor !== "function" || !(VERIFY_UPGRADE in executor)) {
    return undefined;
  }
  const check = executor[VERIFY_UPGRADE];
  if (typeof check !== "function") {
    return undefined;
  }
  return async (request) =>
    readUpgradeVerdict(await Reflect.apply(check, executor, [request]));
}
