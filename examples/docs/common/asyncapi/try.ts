import { z } from "zod";
import { app } from "./server";

// Read the parts of the document this page looks at.
const Channel = z.object({
  address: z.string(),
  messages: z.record(z.string(), z.object({})),
});
const Operation = z.object({
  action: z.string(),
  channel: z.object({ $ref: z.string() }),
});
const Document = z.object({
  asyncapi: z.string(),
  channels: z.record(z.string(), Channel),
  operations: z.record(z.string(), Operation),
});

const answer = await app.fetch("/docs/asyncapi.json");
const doc = Document.parse(await answer.json());
console.log("AsyncAPI", doc.asyncapi);
for (const [name, channel] of Object.entries(doc.channels)) {
  const messages = Object.keys(channel.messages).join(", ");
  console.log(`${name}: ${channel.address} (${messages})`);
}
for (const [name, operation] of Object.entries(doc.operations)) {
  const where = operation.channel.$ref.split("/").pop();
  console.log(`${name}: ${operation.action} on ${where}`);
}

const page = await app.fetch("/docs/asyncapi");
console.log("page", page.status, page.headers.get("content-type"));
