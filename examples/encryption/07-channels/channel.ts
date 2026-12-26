/**
 * An encrypted WebSocket channel. Its contract says `encrypted: true`, the
 * server gives its `decryptor` and the page its `encryptor`. The rest is the
 * channel you know: sends, requests, pushes and `publish()`.
 *
 * ```bash
 * bun 07-channels/channel.ts
 * ```
 *
 * - **A missing half stops the app**: neither side falls back to plain text.
 * - The page's first message is its hello, and the server's answer proves that
 *   it has the private key. Nothing is sent before that; what you send
 *   meanwhile waits.
 * - `chat.publish()` encrypts a message once for each subscriber, because each
 *   connection has keys of its own.
 * - **`ws.send()`, `ws.publish()` and `server.publish()` go round the
 *   encryption.** Use the channel's own `send()` and `publish()`.
 * - **The AsyncAPI document says so too**: the encrypted channel carries
 *   `x-bunnery-encryption`, and `bun-client generate` writes `encrypted: true`
 *   on its descriptor, so a generated client cannot open it in plain text.
 */
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { generateRoutes } from "@bunnery/client/codegen";
import { generateAsyncApi, generateOpenApi } from "@bunnery/common/lib/docs";
import { createEncryptor } from "@bunnery/encryption";
import { keys } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { open, serveSupport, support } from "./helpers/support";

title("An encrypted WebSocket channel");

const { app, proxy, close, heard, secure } = await serveSupport();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const api = createClient({ baseUrl: proxy.url });

try {
  /* ---------------------------------------------------------------- */
  step("The same message, plain and encrypted");

  const plain = channel(api, open, { params: { ticket: "1" } });
  checkEqual(
    "plain: the server answers",
    await plain.request("say", { text: "marker-hello" }),
    { text: "we got: marker-hello" },
  );
  check("the proxy read it", proxy.saw("marker-hello"));
  show("what the proxy has", proxy.sample("server"));
  plain.close();
  proxy.clear();

  const ada = channel(api, support, { params: { ticket: "42" }, encryptor });
  checkEqual(
    "encrypted: the server answers the same",
    await ada.request("say", { text: "marker-hello" }),
    { text: "we got: marker-hello" },
  );
  check(
    "the proxy did not read it, in either direction",
    !proxy.saw("marker-hello") && !proxy.saw("we got"),
  );
  show("what the proxy has", proxy.sample("server"));
  checkEqual("the server read both", heard, ["marker-hello", "marker-hello"]);
  check("the address stays readable", proxy.saw("/support/42"));

  /* ---------------------------------------------------------------- */
  step("Publishing to many");

  const bob = channel(api, support, { params: { ticket: "43" }, encryptor });
  const news: string[] = [];
  for (const [name, room] of Object.entries({ ada, bob }))
    room.on("news", ({ text }) => void news.push(`${name}: ${text}`));
  await waitFor("both are open", () => bob.state === "open");
  await bob.request("say", { text: "here" }); // bob is subscribed by now

  proxy.clear();
  const sent = await secure.publish(app.server!, "everyone", "news", {
    text: "marker-news",
  });
  await waitFor("both hear the news", () => news.length === 2);
  checkEqual("each got it, opened with its own keys", news.sort(), [
    "ada: marker-news",
    "bob: marker-news",
  ]);
  check("the proxy read neither", !proxy.saw("marker-news"));
  checkEqual("publish() answers the bytes sent to both", sent, proxy.bytes());

  /* ---------------------------------------------------------------- */
  step("A page without an encryptor");

  await checkRejects(
    "does not start",
    () =>
      // @ts-expect-error -- an encrypted channel needs the `encryptor`
      channel(api, support, { params: { ticket: "42" } }),
    { name: "ConfigError" },
  );
  // An older page, or a tool, that sends plain text all the same.
  const old = new WebSocket(`${proxy.url.replace("http", "ws")}/support/42`);
  const ended = Promise.withResolvers<CloseEvent>();
  old.onopen = () => old.send('{"type":"say","data":{"text":"hi"}}');
  old.onclose = ended.resolve;
  const { code, reason } = await ended.promise;
  checkEqual(
    "is closed by the server",
    [code, reason],
    [1008, "ENCRYPTION_REQUIRED"],
  );
  check("and no handler saw what it said", !heard.includes("hi"));

  ada.close();
  bob.close();

  /* ---------------------------------------------------------------- */
  step("The documents, and the generated descriptor");
  const info = { title: "Support", version: "1.0.0" };
  const asyncapi = generateAsyncApi(app, info).document;
  const marks = Object.fromEntries(
    Object.entries(asyncapi.channels ?? {}).map(([name, entry]) => [
      name,
      (entry as Record<string, unknown>)["x-bunnery-encryption"] ?? "none",
    ]),
  );
  show("x-bunnery-encryption per channel", marks);
  checkEqual("the encrypted channel is marked, the plain one not", marks, {
    supportByTicket: true,
    openByTicket: "none",
  });
  const generated = generateRoutes(generateOpenApi(app, info).document, {
    asyncapi,
  }).code;
  // Each descriptor, from its key to the next blank-indented closing brace.
  const descriptor = (path: string) => {
    const start = generated.indexOf(`"${path}": {\n    path:`);
    return generated.slice(start, generated.indexOf("\n  },", start));
  };
  check(
    "bun-client generate: encrypted: true on /support/:ticket",
    descriptor("/support/:ticket").includes("encrypted: true"),
    descriptor("/support/:ticket"),
  );
  check(
    "and not on /open/:ticket",
    !generated.includes('"/open/:ticket": { path: "/open/:ticket", encrypted'),
    generated,
  );
} finally {
  await close();
}

summary();
