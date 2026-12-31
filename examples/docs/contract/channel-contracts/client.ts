import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import type { Said } from "./chat.contract";
import { chat } from "./chat.contract";

const baseUrl = "http://localhost:3000";
const api = createClient({ baseUrl });
const open = { params: { room: "bakery" } };

// The page checks each message before it sends it.
const ada = channel(api, chat, {
  ...open,
  query: { name: "ada" },
});
ada.send("join");

function show(line: Said) {
  console.log(`${line.by} said ${line.text}`);
}
show(await ada.request("say", { text: "Bread at nine" }));

try {
  await ada.request("say", { text: "" });
} catch (error) {
  console.log("page refused:", String(error));
}

// The server checks again: this page skips its own check.
const eve = channel(api, chat, {
  ...open,
  query: { name: "eve" },
  validate: { send: false },
});
eve.send("join");
try {
  await eve.request("say", { text: "" });
} catch (error) {
  console.log("server refused:", String(error));
}

ada.close();
eve.close();
