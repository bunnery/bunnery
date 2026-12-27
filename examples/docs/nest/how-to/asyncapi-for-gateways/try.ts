import { z } from "zod";

const docs = "http://localhost:3000/docs";

/** The parts of the document this script reads. */
const AsyncApi = z.object({
  asyncapi: z.string(),
  channels: z.record(z.string(), z.object({ address: z.string() })),
  operations: z.record(z.string(), z.object({ action: z.string() })),
  components: z.object({ messages: z.record(z.string(), z.json()) }),
});

const json = await fetch(`${docs}/asyncapi.json`);
const document = AsyncApi.parse(await json.json());
console.log("AsyncAPI", document.asyncapi);
for (const [name, channel] of Object.entries(document.channels)) {
  console.log("channel", name, "at", channel.address);
}
for (const [name, operation] of Object.entries(document.operations)) {
  console.log("operation", name, operation.action);
}
const messages = Object.keys(document.components.messages);
console.log("messages", messages.join(", "));

const page = await fetch(`${docs}/asyncapi`);
console.log("page", page.status, page.headers.get("content-type"));
