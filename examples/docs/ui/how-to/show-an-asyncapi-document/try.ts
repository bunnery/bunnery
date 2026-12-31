import { z } from "zod";

const Document = z.object({
  asyncapi: z.string(),
  channels: z.record(
    z.string(),
    z.object({
      address: z.string(),
      messages: z.record(z.string(), z.object({ summary: z.string() })),
    }),
  ),
});

const base = "http://localhost:3000/events-docs";
const page = await fetch(`${base}/`);
console.log(`Page: ${page.status} ${page.headers.get("content-type")}`);

const response = await fetch(`${base}/document.json`);
const document = Document.parse(await response.json());
console.log(`AsyncAPI ${document.asyncapi}`);
for (const channel of Object.values(document.channels)) {
  for (const [name, message] of Object.entries(channel.messages)) {
    console.log(`${channel.address} ${name}: ${message.summary}`);
  }
}
