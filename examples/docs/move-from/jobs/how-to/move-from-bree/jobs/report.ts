import { parentPort, workerData } from "node:worker_threads";

// A Bree job: a file that runs on a worker thread.
const { team } = workerData as { team: string };
console.log(`Report sent to ${team}`);
parentPort?.postMessage("done");
