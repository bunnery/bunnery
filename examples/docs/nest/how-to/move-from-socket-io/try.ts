import { ChatSocket } from "./client";

const url = "ws://localhost:3000/chat";
const ada = new ChatSocket(url);
const grace = new ChatSocket(url);
await Promise.all([ada.ready, grace.ready]);

const heard = new Promise((said) => grace.on("said", said));
ada.emit("say", "Lunch is ready");
console.log("grace heard:", await heard);

const length = await ada.emitWithAck("save", "Buy bread");
console.log("ada's note saved, length", length);

ada.close();
grace.close();
