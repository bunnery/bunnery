// A stand-in for a Slack or Teams incoming webhook: it prints
// each message it is sent.
Bun.serve({
  port: 3000,
  hostname: "127.0.0.1",
  async fetch(req) {
    const { text } = (await req.json()) as { text: string };
    console.log(`Webhook: ${text}`);
    return new Response("ok");
  },
});
console.log("Webhook listening on http://127.0.0.1:3000");
