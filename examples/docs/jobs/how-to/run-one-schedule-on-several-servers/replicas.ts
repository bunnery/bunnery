import { rmSync } from "node:fs";

// Three copies of the same app, as three servers would run it.
const scope = Bun.argv[2] ?? "cluster";
rmSync("runs.log", { force: true });
rmSync("jobs.db", { force: true });

const servers = ["a", "b", "c"].map((name) =>
  Bun.spawn(["bun", "server.ts", name, scope], { stdout: "inherit" }),
);
await Promise.all(servers.map((s) => s.exited));

// How many servers ran each scheduled time.
const lines = (await Bun.file("runs.log").text()).trim().split("\n");
const perSlot = new Map<string, number>();
for (const line of lines) {
  const [slot = ""] = line.split(" ");
  perSlot.set(slot, (perSlot.get(slot) ?? 0) + 1);
}
console.log(
  `Most runs of one scheduled time: ${Math.max(...perSlot.values())}`,
);
