import { BunHttpAdapter, defineChannel } from "@bunnery/common";
import { chat } from "./chat.contract";

const room = defineChannel(chat);
const app = new BunHttpAdapter();

app.ws(
  room.path,
  room.checks(),
  room.handler<{ name: string }>({
    join(ws) {
      const name = ws.data.params.room;
      ws.subscribe(`room:${name}`);
      return { room: name };
    },
    say(ws, message) {
      const line = { by: ws.data.custom.name, text: message.text };
      const topic = `room:${ws.data.params.room}`;
      // To everyone else in the room…
      void room.publish(ws, topic, "said", line);
      // …and, as the reply, to the sender.
      return line;
    },
    typing(ws) {
      const topic = `room:${ws.data.params.room}`;
      const by = ws.data.custom.name;
      void room.publish(ws, topic, "someoneTyping", { by });
    },
  }),
  room.options((req) => ({
    custom: { name: String(req.query.name ?? "someone") },
  })),
);

await app.listen(3000);
console.log(`Listening on ${app.url}`);
