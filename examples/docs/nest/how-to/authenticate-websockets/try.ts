const url = "ws://localhost:3000/chat";

/** Connects with a cookie, and prints the first thing that happens. */
function connect(who: string, cookie: string) {
  const socket = new WebSocket(url, { headers: { cookie } });
  return new Promise<void>((resolve) => {
    socket.addEventListener("message", (message) => {
      console.log(`${who}: ${String(message.data)}`);
      socket.close();
      resolve();
    });
    socket.addEventListener("error", () => {
      console.log(`${who}: refused`);
      resolve();
    });
  });
}

await connect("ada", "sid=sid-ada");
await connect("stranger", "sid=made-up");

// What a refused browser is told: the upgrade request, sent by hand.
const upgrade = {
  Upgrade: "websocket",
  Connection: "Upgrade",
  "Sec-WebSocket-Version": "13",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
  Cookie: "sid=made-up",
};
const answer = await fetch("http://localhost:3000/chat", {
  headers: upgrade,
});
console.log("the refusal:", answer.status, await answer.text());
