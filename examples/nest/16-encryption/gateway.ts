/**
 * An encrypted WebSocket gateway. `@Encrypted()` on the class covers whole
 * connections, in both directions. Handlers, pipes and `@ValidateMessage()`
 * see ordinary messages, and the page opens it with `channel()` and an
 * encryptor.
 *
 * ```bash
 * bun 16-encryption/gateway.ts   # from examples/nest
 * ```
 *
 * - **`handleConnection` runs once the connection is encrypted**, so what it
 *   sends is encrypted too. Check who is calling before that, with the
 *   adapter's `onUpgrade`.
 * - `client.send()`, `client.emit()` and `server.publish()` encrypt by
 *   themselves here. A topic is the whole server's: a plain gateway's client
 *   that is subscribed to it gets the message in plain text.
 * - `client.close(code, reason)` leaves the reason out, because anyone on the
 *   way could read it.
 */
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title, waitFor } from "../shared/console";
import { keys, serveApp } from "./helpers/api";
import { channels } from "./helpers/api.gen";
import { SupportGateway } from "./modules/support/support.gateway";

title("An encrypted WebSocket gateway");

const { app, server, proxy, close } = await serveApp();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const api = createClient({ baseUrl: proxy.url });

try {
  step("The same message, plain and encrypted");
  const plain = channel(api, channels["/support/plain"]);
  const heard: string[] = [];
  plain.on("news", ({ text }) => void heard.push(text));
  plain.on("said", ({ text }) => void heard.push(text));
  plain.send("say", { text: "marker card 4242" });
  await waitFor("both messages", () => heard.length === 2);
  checkEqual("a plain gateway", heard, [
    "marker welcome",
    "we got: marker card 4242",
  ]);
  check("the proxy reads it", proxy.saw("marker card"));
  plain.close();
  proxy.clear();

  checkEqual(
    "the generated descriptor says which one is encrypted",
    ["/support/plain", "/support"].map(
      (path) => "encrypted" in channels[path as keyof typeof channels],
    ),
    [false, true],
  );
  const support = channel(api, channels["/support"], { encryptor });
  const said: string[] = [];
  support.on("news", ({ text }) => void said.push(text));
  support.on("said", ({ text }) => void said.push(text));
  support.send("say", { text: "marker card 4242" });
  await waitFor("both messages", () => said.length === 2);
  checkEqual("the encrypted one answers the same", said, heard);
  check("the proxy reads neither", !proxy.saw("marker"));

  step("What the server sends by itself");
  proxy.clear();
  server.publish(
    "everyone",
    JSON.stringify({
      type: 2,
      namespace: "/",
      data: ["news", { text: "marker for all" }],
    }),
  );
  await waitFor("the news", () => said.length === 3);
  checkEqual("server.publish() arrives", said[2], "marker for all");
  check("and is encrypted", !proxy.saw("marker for all"));

  step("A page without an encryptor");
  await checkRejects(
    "does not start",
    () => channel(api, channels["/support"]),
    { name: "ConfigError" },
  );
  // An older page, or a tool, that sends plain text all the same.
  const old = new WebSocket(`${proxy.url.replace("http", "ws")}/support`);
  const ended = Promise.withResolvers<CloseEvent>();
  old.onopen = () => old.send('{"type":2,"data":["say",{"text":"hi"}]}');
  old.onclose = ended.resolve;
  const { code, reason } = await ended.promise;
  checkEqual(
    "is closed by the server",
    [code, reason],
    [1008, "ENCRYPTION_REQUIRED"],
  );
  checkEqual(
    "and handleConnection did not hear of it",
    app.get(SupportGateway).connected,
    1,
  );
  support.close();
} finally {
  await close();
}

summary();
