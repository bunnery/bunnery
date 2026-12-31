/** Opens a connection and waits until it is open. */
async function open(url: string): Promise<WebSocket> {
  const socket = new WebSocket(url);
  await new Promise((resolve) =>
    socket.addEventListener("open", resolve, { once: true }),
  );
  return socket;
}

/** Sends two events, and prints the first reply: the one the port answers. */
async function ask(socket: WebSocket, who: string, events: string[]) {
  const reply = new Promise<string>((resolve) => {
    socket.addEventListener(
      "message",
      (message) => resolve(String(message.data)),
      { once: true },
    );
  });
  for (const event of events) {
    socket.send(
      JSON.stringify({ type: 2, namespace: "/", data: [event, "hello"] }),
    );
  }
  console.log(`${who}:`, await reply);
}

const chat = await open("ws://localhost:3000/");
const admin = await open("ws://localhost:4000/");

// Each asks for the other port's event first: it goes unanswered.
await ask(chat, "on 3000", ["stats", "say"]);
await ask(admin, "on 4000", ["say", "stats"]);
chat.close();
admin.close();
