import { z } from "zod";

const base = "http://127.0.0.1:3000";
// The two answers this script reads, checked as they come.
const Accepted = z.object({ status: z.string() });
const Status = z.object({
  state: z.string(),
  file: z.string().nullable(),
});

const asked = await fetch(`${base}/reports`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ month: "2026-12" }),
});
const { status } = Accepted.parse(await asked.json());
console.log(asked.status, "Accepted");

// Ask how it went until it is done.
let report: z.infer<typeof Status>;
do {
  await Bun.sleep(150);
  const reply = await fetch(`${base}${status}`);
  report = Status.parse(await reply.json());
} while (report.state !== "completed" && report.state !== "dead");
console.log(report.state, report.file);

const bad = await fetch(`${base}/reports`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ month: "December" }),
});
console.log(bad.status, await bad.text());
