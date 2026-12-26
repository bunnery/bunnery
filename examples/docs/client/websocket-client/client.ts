import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { chat } from "./chat.contract";

const api = createClient({ baseUrl: "http://localhost:3000" });

const ada = channel(api, chat, {
  params: { room: "lobby" },
  query: { name: "ada" },
});
const grace = channel(api, chat, {
  params: { room: "lobby" },
  query: { name: "grace" },
});
ada.on("$state", (state) => console.log(`ada: ${state}`));

// Both wait for the server to put them in the room.
await Promise.all([ada.request("join"), grace.request("join")]);

// Messages the server pushes to grace, by type.
const typing = new Promise<string>((resolve) => {
  grace.on("someoneTyping", (m) => resolve(m.by));
});
const said = new Promise<string>((resolve) => {
  grace.on("said", (m) => resolve(`${m.by}: ${m.text}`));
});

// A message with no reply.
ada.send("typing");
// A message, and the reply that carries its id.
const reply = await ada.request("say", { text: "Hello!" });

console.log(`ada's reply: ${reply.by} said ${reply.text}`);
console.log(`grace saw ${await typing} typing`);
console.log(`grace heard ${await said}`);

ada.close();
grace.close();
