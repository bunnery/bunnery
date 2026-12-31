// One visitor's socket, as the proxy in front reports it.
const headers = { "X-Forwarded-For": "203.0.113.5" };
const url = "ws://localhost:3000/live";
const ws = new WebSocket(url, { headers });

let echoes = 0;
ws.addEventListener("message", () => echoes++);
const closed = new Promise<CloseEvent>((resolve) => {
  ws.addEventListener("close", resolve);
});
await new Promise((resolve) => {
  ws.addEventListener("open", resolve);
});

// Thirty messages at once.
for (let i = 1; i <= 30; i++) ws.send(`message ${i}`);

const { code, reason } = await closed;
console.log(`Echoed: ${echoes} of 30`);
console.log(`Closed: ${code} ${reason}`);
