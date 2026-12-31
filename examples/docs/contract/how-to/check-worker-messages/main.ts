import { ContractError, createReceiver } from "@bunnery/contract";
import { z } from "zod";
import { thumbnail } from "./contract";

const file = new URL("./worker.ts", import.meta.url);
const worker = new Worker(file.href);

// The worker's answers: a result the contract checks, or
// a refusal, which a schema of its own reads.
const read = createReceiver(thumbnail, "outbound");
const Issue = z.object({
  target: z.string(),
  message: z.string(),
  path: z.string(),
});
const Refusal = z.object({
  issues: z.array(Issue),
});
async function check(value: unknown) {
  const refusal = Refusal.safeParse(value);
  return refusal.success ? refusal.data : read(value);
}
type Answer = Awaited<ReturnType<typeof check>>;

// Posts one message and waits for the worker's answer.
function ask(message: object | string): Promise<Answer> {
  return new Promise((resolve) => {
    function answered(event: MessageEvent<unknown>) {
      resolve(check(event.data));
    }
    const once = { once: true };
    worker.addEventListener("message", answered, once);
    worker.postMessage(message);
  });
}

function show(answer: Answer) {
  if (answer instanceof ContractError) console.log("bad answer");
  else console.log(JSON.stringify(answer));
}

show(await ask({ data: { width: -1, height: 600 } }));
show(await ask("not a job at all"));
show(await ask({ data: { width: 800, height: 600 } }));

worker.terminate();
