const address = "ws://127.0.0.1:3000/chat/kitchen";

// Waits for the next message on a connection.
function nextMessage(socket: WebSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.onmessage = (event) => resolve(String(event.data));
  });
}

async function join(name: string) {
  const socket = new WebSocket(address);
  console.log(`${name} hears: ${await nextMessage(socket)}`);
  return socket;
}

const ana = await join("Ana");
const ben = await join("Ben");

const anaHears = nextMessage(ana);
const benHears = nextMessage(ben);
ana.send("Lunch is ready");
console.log(`Ana hears: ${await anaHears}`);
console.log(`Ben hears: ${await benHears}`);

ana.close();
ben.close();
