import { z } from "zod";

const Done = z.object({
  data: z.tuple([
    z.literal("done"),
    z.object({ id: z.string(), mostAtOnce: z.number() }),
  ]),
});

/** Opens a connection to the gateway and waits until it is open. */
async function open(): Promise<WebSocket> {
  const socket = new WebSocket("ws://localhost:3000/work");
  await new Promise((resolve) =>
    socket.addEventListener("open", resolve, { once: true }),
  );
  return socket;
}

const arrived: string[] = [];
let most = 0;
const allDone = Promise.withResolvers<void>();

function listen(socket: WebSocket) {
  socket.addEventListener("message", (message) => {
    const done = Done.parse(JSON.parse(String(message.data))).data[1];
    arrived.push(done.id);
    most = Math.max(most, done.mostAtOnce);
    if (arrived.length === 6) allDone.resolve();
  });
}

const ada = await open();
const grace = await open();
listen(ada);
listen(grace);

// Ada sends five at once, then Grace one.
for (const n of [1, 2, 3, 4, 5]) {
  ada.send(
    JSON.stringify({ type: 2, namespace: "/", data: ["work", `ada-${n}`] }),
  );
}
grace.send(
  JSON.stringify({ type: 2, namespace: "/", data: ["work", "grace-1"] }),
);

await allDone.promise;
console.log("most of one client's handlers at once:", most);
console.log(
  "ada's in order:",
  arrived.filter((id) => id.startsWith("ada")).join(" "),
);
console.log(
  "grace before ada-5:",
  arrived.indexOf("grace-1") < arrived.indexOf("ada-5"),
);
ada.close();
grace.close();
