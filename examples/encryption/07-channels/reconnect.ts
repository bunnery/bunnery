/**
 * An encrypted channel whose connection is lost. The client connects again by
 * itself, with new keys, and sends what waited meanwhile, encrypted for the
 * new connection.
 *
 * ```bash
 * bun 07-channels/reconnect.ts
 * ```
 *
 * - A request that was waiting for its answer ends with a `DisconnectedError`,
 *   as on any channel, unless it has `retry: true`.
 * - A message that was changed, repeated or left out on the way ends the
 *   connection as well, and the client connects again. Your handlers never
 *   see it.
 * - Put back what the server forgot in `resubscribe`, which runs after every
 *   open.
 */
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { keys } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { serveSupport, support } from "./helpers/support";

title("An encrypted channel that reconnects");

const { proxy, close, heard, sockets } = await serveSupport();
const api = createClient({ baseUrl: proxy.url });

try {
  const states: string[] = [];
  let opened = 0;
  const ticket = channel(api, support, {
    params: { ticket: "42" },
    encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    reconnect: { initialMs: 200, maxMs: 200 },
    resubscribe: () => void opened++,
  });
  ticket.on("$state", (state) => void states.push(state));

  step("The network drops");
  await ticket.request("say", { text: "marker-before" });
  checkEqual("one connection so far", opened, 1);

  proxy.cut();
  await waitFor("the client to notice", () => ticket.state !== "open");
  ticket.send("say", { text: "marker-while-away" }); // waits
  const reply = await ticket.request("say", { text: "marker-after" });

  step("And comes back");
  show("states", states);
  checkEqual("the next request is answered", reply, {
    text: "we got: marker-after",
  });
  checkEqual("on a second connection", opened, 2);
  checkEqual("nothing was lost, and the order held", heard, [
    "marker-before",
    "marker-while-away",
    "marker-after",
  ]);
  check("the proxy read none of it", !proxy.saw("marker"));

  step("A message that goes round the encryption");
  const [socket] = sockets;
  socket.send('{"type":"news","data":{"text":"plain"}}'); // a mistake
  await waitFor("the client to connect again", () => opened === 3);
  checkEqual(
    "the client refused it, and goes on",
    await ticket.request("say", { text: "still here" }),
    { text: "we got: still here" },
  );
  ticket.close();
} finally {
  await close();
}

summary();
