import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import { channelContract } from "@bunnery/contract";
import { createEncryptor } from "@bunnery/encryption";
import { z } from "zod";

const Message = z.object({ text: z.string() });

// The contract the server and the page share.
const support = channelContract({
  path: "/support/:ticket",
  receives: { say: Message },
  sends: { said: Message },
  replies: { say: "said" },
  encrypted: true,
});

const publicKeys = "bxp1.2026.…";
const encryptor = createEncryptor({ publicKeys });
const api = createClient({ baseUrl: "https://api.example.com" });
/** Opens the ticket; `debug` in a development build only. */
export function openTicket(debug: boolean) {
  return channel(api, support, {
    params: { ticket: "42" },
    encryptor,
    // Each message, before it is encrypted or after it is opened.
    onExchange: debug
      ? ({ direction, data }) => console.debug(direction, data)
      : undefined,
  });
}
