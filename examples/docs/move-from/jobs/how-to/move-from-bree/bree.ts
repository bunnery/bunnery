import path from "node:path";
import Bree from "bree";

// The app before the move: Bree, one worker thread per run.
const bree = new Bree({
  root: path.join(import.meta.dir, "jobs"),
  jobs: [
    {
      name: "report",
      interval: "1h",
      closeWorkerAfterMs: 60_000,
      worker: { workerData: { team: "ops" } },
    },
  ],
});

await bree.start();
