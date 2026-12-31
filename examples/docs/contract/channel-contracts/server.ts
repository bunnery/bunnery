import { BunHttpAdapter, defineChannel } from "@bunnery/common";
import { chat } from "./chat.contract";

// The server's half of the same contract.
const room = defineChannel(chat);
const app = new BunHttpAdapter();

app.ws(
  room.path,
  room.checks(),
  room.handler<{ name: string }>({
    join(ws) {
      ws.subscribe(`room:${ws.data.params.room}`);
    },
    // `message.text` is a string: the contract says so.
    say(ws, message) {
      const by = ws.data.custom.name;
      return { by, text: message.text };
    },
  }),
  room.options((req) => ({
    custom: { name: String(req.query.name) },
  })),
);

await app.listen(3000);
console.log(`Listening on ${app.url}`);
