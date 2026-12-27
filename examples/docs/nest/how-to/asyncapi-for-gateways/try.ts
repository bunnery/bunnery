const docs = "http://localhost:3000/docs";

const json = await fetch(`${docs}/asyncapi.json`);
const document = (await json.json()) as {
  asyncapi: string;
  channels: Record<string, { address: string }>;
  operations: Record<string, { action: string }>;
  components: { messages: Record<string, unknown> };
};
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
