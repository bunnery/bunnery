import { BunHttpAdapter, defineChannel } from "@bunnery/common";
import pino from "pino";
import { z } from "zod";

// timestamp and base are off so the output matches this page.
// Leave both out in your own app.
const logger = pino({ timestamp: false, base: null });

/** A channel that logs a message off its contract and still handles it. */
function room(path: string) {
  return defineChannel({
    path,
    receives: { say: z.object({ text: z.string() }) },
    sends: {},
    messageValidation: { in: "warn" },
  });
}
const chat = room("/chat");
const support = room("/support");

/** Resolves the wait for the message the handler received. */
let received = () => {};
const say = () => received();

const app = new BunHttpAdapter(0, { logger });
// Logs through the app's logger.
app.ws(chat.path, chat.handler({ say }));
// Logs through a logger of its own.
app.ws(
  support.path,
  support.handler({ say }, { logger: logger.child({ channel: "support" }) }),
);
await app.listen(0);

for (const path of [chat.path, support.path]) {
  const socket = new WebSocket(`${app.url.replace(/^http/, "ws")}${path}`);
  await new Promise((resolve) => socket.addEventListener("open", resolve));
  const handled = new Promise<void>((resolve) => (received = resolve));
  socket.send(JSON.stringify({ type: "say", data: { text: 42 } }));
  await handled;
  socket.close();
}
await app.close();
