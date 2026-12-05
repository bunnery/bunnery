const url = "ws://localhost:3000/chat";

/** Waits for the next message on a connection. */
function next(socket: WebSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.addEventListener(
      "message",
      (message) => resolve(String(message.data)),
      { once: true },
    );
  });
}

const ada = new WebSocket(url);
console.log("ada:", await next(ada));
const grace = new WebSocket(url);
console.log("grace:", await next(grace));

// Listen on both before Ada speaks.
const replies = Promise.all([next(ada), next(grace)]);
const packet = {
  type: 2, // an event
  namespace: "/chat",
  data: ["say", "Lunch is ready"],
};
ada.send(JSON.stringify(packet));

const [toAda, toGrace] = await replies;
console.log("ada:", toAda);
console.log("grace:", toGrace);
ada.close();
grace.close();
