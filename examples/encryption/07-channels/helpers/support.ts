/**
 * The channel of the `07-channels` examples, once encrypted and once not, and
 * a server for either. A helper, not an example.
 *
 * The contracts hold no key and no server code, so a page can import them.
 */
import type { ServerWebSocket } from "bun";
import { defineChannel } from "@bunnery/common";
import { channelContract } from "@bunnery/contract";
import { z } from "zod";
import { createApp, decryptor, serve } from "../../shared/app";

const Message = z.object({ text: z.string().min(1) });
const messages = {
  receives: { say: Message },
  sends: { said: Message, news: Message },
  replies: { say: "said" },
} as const;

/** The encrypted channel: `encrypted: true` is all that its contract says of it. */
export const support = channelContract({
  ...messages,
  path: "/support/:ticket",
  encrypted: true,
});

/** The same channel in plain text: the control. */
export const open = channelContract({ ...messages, path: "/open/:ticket" });

/** Serves both channels, behind a recording proxy. */
export async function serveSupport() {
  const secure = defineChannel(support);
  const plain = defineChannel(open);
  const app = createApp();
  /** What the server read, in order. */
  const heard: string[] = [];
  /** The sockets that are open now. */
  const sockets = new Set<ServerWebSocket<unknown>>();

  app.webSocketAdapter.on("open", (ws) => {
    sockets.add(ws);
    ws.subscribe("everyone");
  });
  app.webSocketAdapter.on("close", (ws) => void sockets.delete(ws));

  /** Answers a message: the same for both. */
  const say = (_ws: unknown, { text }: { text: string }): { text: string } => {
    heard.push(text);
    return { text: `we got: ${text}` };
  };
  app.ws(
    secure.path,
    secure.checks(),
    secure.handler({ say }, { decryptor }), // the server's half
  );
  app.ws(plain.path, plain.checks(), plain.handler({ say }));

  const served = await serve(app);
  return { ...served, app, heard, sockets, secure, plain };
}
