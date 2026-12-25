/**
 * Run by `ready.test.ts` in a process of its own: subscriptions whose
 * `ready` rejects and that nobody reads, then prints how many unhandled
 * rejections the process saw. With `plant`, also one bare rejected promise,
 * the negative control.
 */
import { connectJobsLive } from "../../../lib/api/contract";
import { FakeSocket, FakeTimers, hello, settle } from "./fakes";

let unhandled = 0;
process.on("unhandledRejection", () => unhandled++);

const live = connectJobsLive({
  url: "ws://localhost/jobs-api/ws",
  createSocket: (url, protocols) => new FakeSocket(url, protocols),
  "~internals": { timers: new FakeTimers(), random: () => 0 },
});
const socket = FakeSocket.last;
socket.open();
socket.receive(hello());
await settle();
live.subscribe(["queue/secret"]);
await settle();
const [frame] = socket.ops("subscribe");
socket.receive({
  type: "ack",
  id: frame!.id,
  op: "subscribe",
  channels: [],
  rejected: [
    { channel: "queue/secret", code: "FORBIDDEN", status: 403, detail: "no" },
  ],
  seq: 0,
});
// One more, rejected by close() before any answer.
live.subscribe(["queues"]);
live.close();
if (process.argv.includes("plant")) void Promise.reject(new Error("planted"));
await Bun.sleep(20);
console.log(`unhandled: ${unhandled}`);
