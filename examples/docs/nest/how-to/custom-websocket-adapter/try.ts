const socket = new WebSocket("ws://localhost:3000/");

/** Waits for the next message on the connection. */
function next(): Promise<string> {
  return new Promise((resolve) => {
    socket.addEventListener(
      "message",
      (message) => resolve(String(message.data)),
      { once: true },
    );
  });
}

console.log(await next());
socket.send(JSON.stringify({ type: 2, namespace: "/", data: ["echo", "one"] }));
console.log(await next());
socket.send(JSON.stringify({ type: 2, namespace: "/", data: ["echo", "two"] }));
console.log(await next());
socket.close();
