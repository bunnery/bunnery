import { afterEach, expect, test } from "bun:test";
import { createTestLogger } from "@bunnery/common";
import type { Job } from "@bunnery/jobs";
import { MemoryDriver } from "@bunnery/jobs";
import type { Welcome } from "./signup";
import { signupQueue } from "./signup";

const open: ReturnType<typeof signupQueue>[] = [];
afterEach(async () => {
  for (const app of open.splice(0)) {
    await app.worker.close();
    await app.queue.close();
  }
});

// A fresh store for each test, and a logger that keeps quiet.
function setup() {
  // Its events are an array a test can read.
  const { logger } = createTestLogger();
  const options = {
    namespace: "test",
    driver: new MemoryDriver(),
    logger,
  };
  const app = signupQueue(options);
  open.push(app);
  void app.worker.run();
  return app;
}

interface Ended {
  state: "completed" | "dead";
  job: Job<Welcome, string>;
  result?: string;
}

// Resolves with how the next job ended.
function nextEnd(worker: ReturnType<typeof setup>["worker"]) {
  return new Promise<Ended>((resolve) => {
    worker.once("completed", (job, result) =>
      resolve({ state: "completed", job, result }),
    );
    worker.once("dead", (job) => resolve({ state: "dead", job }));
  });
}

test("a welcome job completes", async () => {
  const { queue, worker } = setup();
  const ended = nextEnd(worker);
  await queue.add("welcome", { email: "ada@example.com" });

  const { state, result } = await ended;
  expect(state).toBe("completed");
  expect(result).toBe("welcomed ada@example.com");
});

test("a bad address is not tried again", async () => {
  const { queue, worker } = setup();
  const ended = nextEnd(worker);
  const options = { attempts: 3, backoff: 10 };
  await queue.add("welcome", { email: "ada" }, options);

  const { state, job } = await ended;
  expect(state).toBe("dead");
  expect(job.attemptsMade).toBe(1);
});
