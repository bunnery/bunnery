/**
 * An encrypted gateway behind a proxy that changes the path, built in a test
 * with `Test.createTestingModule()`. The client encrypts for the address it
 * calls, and the gateway compares it with the one that arrived.
 *
 * ```bash
 * bun 16-encryption/socket-path.ts   # from examples/nest
 * ```
 *
 * - The page calls `/v1/support`, and the proxy hands the app `/support`.
 *   Without `socketPath` the two do not match: the connection is closed with
 *   `1008` and `WRONG_ROUTE`, and the gateway never hears of it. With
 *   `socketPath: ({ path }) => "/v1" + path` it works.
 * - In a test, `Test.createTestingModule(…).compile()`, then
 *   `createNestApplication(adapter)` and
 *   `app.useWebSocketAdapter(adapter.webSocketAdapter)`, work as in the app.
 * - `client.ping()` is sent without data; with data it throws a `TypeError`,
 *   since the data would leave in plain text.
 * - The app is in `modules/proxied/`.
 */
import type { PingOutcome } from "./modules/proxied/proxied.interface";
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunHttpAdapter } from "@bunnery/nest";
import { Test } from "@nestjs/testing";
import { startProxy } from "../../encryption/shared/proxy";
import { check, checkEqual, summary } from "../shared/check";
import { step, title, waitFor } from "../shared/console";
import { channels } from "./helpers/api.gen";
import { ProxiedModule } from "./modules/proxied/proxied.module";
import { ClientsLog } from "./modules/proxied/proxied.service";
import "reflect-metadata";

title("An encrypted gateway behind a proxy that changes the path");

const keys = generateEncryptionKeys();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });

/** What one run saw: the messages the page heard, and the gateway's log. */
interface Run {
  heard: string[];
  /** How the channel ended, when it did: its error's name, code and reason. */
  ended: { name: string; code?: number; reason?: string } | undefined;
  connected: number;
  pings: PingOutcome[];
  proxySawMarker: boolean;
}

/** Builds the app in a testing module, behind a proxy that removes `/v1`, and says one thing. */
async function run(prefix: string | undefined): Promise<Run> {
  const moduleRef = await Test.createTestingModule({
    imports: [ProxiedModule.forRoot({ keys: keys.privateKey, prefix })],
  }).compile();
  const adapter = new BunHttpAdapter(0);
  const app = moduleRef.createNestApplication(adapter, { logger: false });
  app.useWebSocketAdapter(adapter.webSocketAdapter);
  await app.listen(0);
  const proxy = startProxy(`http://127.0.0.1:${adapter.listeningPort}`, {
    rewrite: (target) => target.replace(/^\/v1/, ""),
  });
  const heard: string[] = [];
  const support = channel(
    createClient({ baseUrl: `${proxy.url}/v1` }),
    channels["/support"],
    { encryptor },
  );
  let ended: Run["ended"];
  support.on("$error", (error) => {
    ended =
      "reason" in error
        ? { name: error.name, code: error.code, reason: error.reason }
        : { name: error.name };
  });
  try {
    support.on("news", ({ text }) => void heard.push(text));
    support.on("said", ({ text }) => void heard.push(text));
    support.send("say", { text: "marker card 4242" });
    if (prefix === undefined)
      await waitFor("the channel to end", () => ended !== undefined);
    else await waitFor("both messages", () => heard.length === 2);
    const log = app.get(ClientsLog);
    return {
      heard,
      ended,
      connected: log.connected,
      pings: log.pings,
      proxySawMarker: proxy.saw("marker"),
    };
  } finally {
    support.close();
    await proxy.close();
    await app.close();
  }
}

/* ------------------------------------------------------------------ */
step("Without socketPath: the path that arrived is not the one encrypted");

const without = await run(undefined);
checkEqual("the page hears nothing", without.heard, []);
checkEqual(
  "the channel ends: closed with 1008 and WRONG_ROUTE",
  without.ended,
  {
    name: "ChannelClosedError",
    code: 1008,
    reason: "WRONG_ROUTE",
  },
);
checkEqual("the gateway never hears of the client", without.connected, 0);
check("and nothing crossed the proxy in plain text", !without.proxySawMarker);

/* ------------------------------------------------------------------ */
step('With socketPath: ({ path }) => "/v1" + path');

const withPath = await run("/v1");
checkEqual("the page is welcomed and answered", withPath.heard, [
  "marker welcome",
  "we got: marker card 4242",
]);
checkEqual("one connection", withPath.connected, 1);
checkEqual("that the channel did not end", withPath.ended, undefined);
check("the proxy read none of it", !withPath.proxySawMarker);

/* ------------------------------------------------------------------ */
step("client.ping() on an encrypted connection");

checkEqual("with data: a TypeError; without: sent", withPath.pings, [
  { withData: "TypeError", without: "none" },
]);

summary();
