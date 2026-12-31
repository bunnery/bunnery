import {
  BunQueue,
  BunQueueWorker,
  MemoryDriver,
  UnrecoverableJobError,
} from "@bunnery/jobs";

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };
// Children may return anything: keep the strings.
function isText<T>(value: T): value is T & string {
  return typeof value === "string";
}

// Step 1, on the "encode" queue: each part on its own.
const encoder = new BunQueueWorker<{ part: string }, string>(
  "encode",
  (job) => {
    if (job.data.part === "subtitles") {
      throw new UnrecoverableJobError("no subtitle file");
    }
    console.log(`Encoded ${job.data.part}`);
    return `${job.data.part}.mp4`;
  },
  options,
);

// Step 2, on the "join" queue: the parts, in one file.
const joiner = new BunQueueWorker<{ video: string }, string>(
  "join",
  async (job) => {
    const values = await job.getChildrenValues();
    const failed = await job.getChildrenFailures();
    const files = Object.values(values).filter(isText).sort();
    console.log(`Joined ${files.join(" + ")}`);
    console.log(`Left out: ${Object.keys(failed).length} part`);
    return `${job.data.video}.mp4`;
  },
  options,
);

// Step 3, on the "publish" queue: what step 2 made.
const publisher = new BunQueueWorker<{ video: string }>(
  "publish",
  async (job) => {
    const values = await job.getChildrenValues();
    const [file] = Object.values(values).filter(isText);
    console.log(`Published ${file}`);
    for (const worker of [encoder, joiner, publisher]) {
      void worker.close();
    }
  },
  options,
);

const encode = (part: string, optional = false) => ({
  name: "encode",
  data: { part },
  queue: "encode",
  opts: { ignoreFailure: optional },
});

const publish = new BunQueue("publish", options);
await publish.addFlow({
  name: "publish",
  data: { video: "holiday" },
  children: [
    {
      name: "join",
      data: { video: "holiday" },
      queue: "join",
      children: [
        encode("part-1"),
        encode("part-2"),
        encode("part-3"),
        encode("subtitles", true),
      ],
    },
  ],
});

await Promise.all([encoder, joiner, publisher].map((w) => w.run()));
await publish.close();
await driver.close();
