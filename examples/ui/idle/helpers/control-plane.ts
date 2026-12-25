// The control plane the idle examples put a timeout over: a real
// `createSecurityApi()` on the example's clock, with the host's session
// hooks (sign-out, and the password check that unlocks), served beside the
// host's own page on port 0.
import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import type { Operator } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";

/** The password this example's operator unlocks with: a placeholder. */
export const PASSWORD = "correct-horse-placeholder";

/** The control plane, the clock it runs on, and what its hooks saw. */
export interface ControlPlane {
  /** The adapter serving the API and the host's page. */
  readonly app: BunHttpAdapter;
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** Moves the control plane's clock on by `ms`. */
  readonly advance: (ms: number) => void;
  /** The sessions the host's `end` signed out. */
  readonly ended: string[];
  /** Asks `GET /session` as the operator, as an earlier page of the app did. */
  readonly ask: () => Promise<{ idle: { remainingMs: number } | null }>;
  /** Stops the server and the API. */
  readonly close: () => Promise<void>;
}

/**
 * Serves the control plane at `/admin/security-api` with the idle timeout on
 * (two minutes, a warning 30 s before, then a lock that the password opens),
 * and `routes` for the host's own page.
 */
export async function controlPlane(
  routes: (app: BunHttpAdapter) => void,
): Promise<ControlPlane> {
  let time = Date.now();
  const now = () => time;
  const ended: string[] = [];
  const api = createSecurityApi({
    store: memoryStore({ now }),
    now,
    basePath: "/admin/security-api",
    // The host's sign-in: the operator in `x-op`, their session `s-<op>`.
    authenticate: (req) => {
      const id = req.request.headers.get("x-op");
      return id === null ? null : { id, name: id, sessionId: `s-${id}` };
    },
    owners: ["alice"],
    allowWithoutStepUp: true,
    sessions: {
      end: (operator: Operator) => {
        ended.push(operator.sessionId!);
      },
      // What this operator can unlock with, and the check of what they typed.
      factors: () => ["password"],
      verify: (_req, _operator, given) => given.password === PASSWORD,
      policy: {
        enabled: true,
        timeout: "2m",
        warnBefore: "30s",
        activity: ["pointer", "keyboard", "navigation", "write"],
        onExpire: "lock",
        unlockWith: "password",
      },
    },
    signing: {
      keyId: "sk_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    audit: {
      signing: {
        keyId: "ak_example",
        privateKey: generateKeyPairSync("ed25519").privateKey,
      },
      allowNoExternalCheckpoints: true,
    },
    bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
    logger: () => {},
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  app.use(api.basePath, api.router);
  routes(app);
  const server = await app.listen(0, "127.0.0.1");
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    app,
    origin,
    advance: (ms) => {
      time += ms;
    },
    ended,
    ask: async () =>
      (await (
        await fetch(`${origin}${api.basePath}/session`, {
          headers: { "x-op": "alice", "x-bun-security-csrf": "1" },
        })
      ).json()) as { idle: { remainingMs: number } | null },
    close: async () => {
      api.close();
      await app.close();
    },
  };
}

/** The directory of `@bunnery/ui`'s files, as installed. */
export const UI_PACKAGE = join(
  Bun.resolveSync("@bunnery/ui/package.json", import.meta.dir),
  "..",
);
