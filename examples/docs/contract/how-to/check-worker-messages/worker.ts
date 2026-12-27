import { ContractError, createReceiver, createSender } from "@bunnery/contract";
import { thumbnail } from "./contract";

declare const self: Worker;

const receive = createReceiver(thumbnail, "inbound");
const reply = createSender(thumbnail, "outbound");

self.onmessage = async (event: MessageEvent<unknown>) => {
  // Whatever was posted, the worker reads it here.
  const job = await receive(event.data);
  if (job instanceof ContractError) {
    self.postMessage({ issues: job.issues });
    return;
  }
  const { width, height } = job.data;
  const answer = await reply({
    result: { pixels: width * height },
  });
  self.postMessage(answer);
};
