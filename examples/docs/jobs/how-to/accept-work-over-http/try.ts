const base = "http://127.0.0.1:3000";

const asked = await fetch(`${base}/reports`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ month: "2026-12" }),
});
const { status } = (await asked.json()) as { status: string };
console.log(asked.status, "Accepted");

// Ask how it went until it is done.
interface Status {
  state: string;
  file: string | null;
}
let report: Status;
do {
  await Bun.sleep(150);
  const reply = await fetch(`${base}${status}`);
  report = (await reply.json()) as Status;
} while (report.state !== "completed" && report.state !== "dead");
console.log(report.state, report.file);

const bad = await fetch(`${base}/reports`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ month: "December" }),
});
console.log(bad.status, await bad.text());
