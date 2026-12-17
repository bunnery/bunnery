import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { support } from "./channel";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const api = createClient({ baseUrl: "http://localhost:3000" });

const ticket = channel(api, support, { params: { ticket: "42" }, encryptor });
const reply = await ticket.request("say", { text: "I am allergic to peanuts" });
console.log(reply.text);
ticket.close();

// A client that does not encrypt.
const plain = new WebSocket("ws://localhost:3000/support/42");
plain.onopen = () => plain.send('{"type":"say","data":{"text":"hello"}}');
plain.onclose = ({ code, reason }) => {
  console.log("Plain:", code, reason);

  // A page of another site: the browser writes the Origin, so we play one.
  const headers = { origin: "https://other.example" };
  const other = new WebSocket("ws://localhost:3000/support/42", { headers });
  other.onopen = () => console.log("Another site: let in");
  other.onerror = () => console.log("Another site: refused");
};
