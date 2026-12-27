const file = new URL("./worker.ts", import.meta.url);
const worker = new Worker(file.href);

// Posts one message and waits for the worker's answer.
function ask(message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    function answered(event: MessageEvent) {
      resolve(event.data);
    }
    const once = { once: true };
    worker.addEventListener("message", answered, once);
    worker.postMessage(message);
  });
}

function show(answer: unknown) {
  console.log(JSON.stringify(answer));
}

show(await ask({ data: { width: -1, height: 600 } }));
show(await ask("not a job at all"));
show(await ask({ data: { width: 800, height: 600 } }));

worker.terminate();
