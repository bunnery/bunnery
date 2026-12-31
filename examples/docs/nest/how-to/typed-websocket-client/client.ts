import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { chat } from "./chat.shared";

const api = createClient({ baseUrl: "http://localhost:3000" });
const room = channel(api, chat, { codec: "bun-nest" });

// Every "said" event, typed { from: string; text: string }.
room.on("said", (said) => {
  console.log(`${said.from} said: ${said.text}`);
});

// request() waits for the gateway's ack, typed by SayAck.
const ack = await room.request("say", { text: "Lunch is ready" });
console.log("ack:", JSON.stringify(ack));

// The client checks a message before it is sent.
try {
  room.send("say", { text: "" });
} catch (error) {
  console.log("refused:", error instanceof Error ? error.name : error);
}

room.close();
