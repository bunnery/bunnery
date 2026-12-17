import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { support } from "./channel";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const api = createClient({ baseUrl: "http://localhost:3000" });

const chat = channel(api, support, { codec: "bun-nest", encryptor });
chat.on("said", ({ text }) => {
  console.log(text);
  if (!text.startsWith("We got")) return;
  chat.close();
  connectWithoutKeys();
});
chat.send("say", { text: "I am allergic to peanuts" });

/** A client that does not encrypt. */
function connectWithoutKeys() {
  const plain = new WebSocket("ws://localhost:3000/support");
  plain.onopen = () => plain.send('{"type":2,"data":["say",{"text":"hello"}]}');
  plain.onclose = ({ code, reason }) => console.log("Plain:", code, reason);
}
