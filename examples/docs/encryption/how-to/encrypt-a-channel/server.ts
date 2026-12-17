import type { RouterMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter, defineChannel } from "@bunnery/common";
import { createDecryptor } from "@bunnery/encryption/server";
import { support } from "./channel";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const chat = defineChannel(support);

const handlers = chat.handler(
  {
    say(ws, { text }) {
      return { text: `We got: ${text}` };
    },
  },
  { decryptor },
);

// The sites whose pages may connect.
const pages = ["http://localhost:3000"];

const ownPages: RouterMiddlewareHandler = (req, res, next) => {
  const origin = req.get("origin");
  if (origin === null || pages.includes(origin)) next();
  else res.status(403).send("Not from this site");
};

const app = new BunHttpAdapter();
app.ws(chat.path, ownPages, chat.checks(), handlers);

await app.listen(3000);
console.log("Listening on http://localhost:3000");
