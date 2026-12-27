import { rm } from "node:fs/promises";
import { Mutex, Semaphore, waitUntil, withTimeout } from "@bunnery/common";
import { z } from "zod";

const photos = ["beach", "cake", "stuck", "dog"];
photos.push("fern", "gate");

// Stand-in for real work: "stuck" never finishes.
function resize(photo: string) {
  if (photo === "stuck") return new Promise<string>(() => {});
  return Bun.sleep(50).then(() => `${photo}-small.jpg`);
}

// A tally in a JSON file, which every task reads and
// writes again: one task at a time in between.
const tally = Bun.file("done.json");
const Done = z.array(z.string());
const writing = new Mutex();
function record(name: string) {
  return writing.runExclusive(async () => {
    const done = Done.parse(await tally.json());
    done.push(name);
    await Bun.write(tally, JSON.stringify(done));
  });
}

// At most two at once, and none for more than a second.
const slots = new Semaphore(2);
let running = 0;
let most = 0;
function shrink(photo: string) {
  return slots.runExclusive(async () => {
    running++;
    most = Math.max(most, running);
    try {
      const small = await withTimeout(resize(photo), 1_000);
      await record(small);
      console.log(`${photo}: done`);
    } catch (error) {
      console.log(`${photo}: ${String(error)}`);
    } finally {
      running--;
    }
  });
}

await Bun.write(tally, "[]");
await Promise.all(photos.map(shrink));
console.log(`at most ${most} at once`);
console.log(await tally.text());

// Wait for a file another program writes, polling every
// 20 ms, for two seconds at most.
const report = Bun.file("report.txt");
await rm("report.txt", { force: true });
setTimeout(() => void Bun.write(report, "ready"), 100);
const every = { interval: 20, timeout: 2_000 };
await waitUntil(() => report.exists(), Boolean, every);
console.log(`report: ${await report.text()}`);

// A file nobody writes: waitUntil gives up.
const missing = Bun.file("never.txt");
const brief = { interval: 20, timeout: 200 };
try {
  await waitUntil(() => missing.exists(), Boolean, brief);
} catch (error) {
  console.log(`never.txt: ${String(error)}`);
}
