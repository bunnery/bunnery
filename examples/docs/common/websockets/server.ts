import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.ws("/chat/:room", {
  open(ws) {
    const room = String(ws.data.params?.room);
    ws.subscribe(room);
    ws.send(`Welcome to the ${room}`);
  },
  message(ws, message) {
    const room = String(ws.data.params?.room);
    app.server?.publish(room, String(message));
  },
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
