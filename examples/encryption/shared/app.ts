/**
 * What the examples that send requests share: a key pair made for this run,
 * and an app behind a recording proxy.
 */
import type { Proxy, ProxyOptions } from "./proxy";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { startProxy } from "./proxy";

/**
 * The key pair of this run. A real one is made once, with
 * `bunx @bunnery/encryption keygen`: the private key goes in the server's
 * secret store, and the public one is built into the page.
 */
export const keys = generateEncryptionKeys({ id: "example" });

/** The server's half: what opens what was encrypted with `keys.publicKey`. */
export const decryptor = createDecryptor({ keys: keys.privateKey });

/** An app that is served, with a proxy in front of it. */
export interface Served {
  /** The proxy. A page calls `proxy.url`. */
  proxy: Proxy;
  /** Stops both. */
  close: () => Promise<void>;
}

/** An app that logs nothing, for the errors that are made on purpose. */
export const createApp = (
  options: ConstructorParameters<typeof BunHttpAdapter>[1] = {},
): BunHttpAdapter => new BunHttpAdapter(0, { logger: noopLogger, ...options });

/** Serves `app` on a free port, behind a recording proxy. */
export async function serve(
  app: BunHttpAdapter,
  options?: ProxyOptions,
): Promise<Served> {
  const { port } = await app.listen(0);
  const proxy = startProxy(`http://127.0.0.1:${port}`, options);
  return {
    proxy,
    close: async () => {
      await proxy.close();
      await app.close();
    },
  };
}

/** The options of a `fetch` that posts `body` as JSON. */
export const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
