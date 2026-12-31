import { BunJobs } from "@bunnery/jobs";
import { sendAlert } from "./alert";

// One program that hears the queues it names, from every
// worker that publishes its events.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
const notifier = await jobs.notifier({ queues: ["jobs"] });

notifier.on("event", (event) => {
  if (event.kind !== "queue" || event.type !== "dead") return;
  const { id, error } = event.payload;
  const text = `${event.target}: ${id} died: ${error.message}`;
  sendAlert(text).catch((cause) => {
    console.log(`Alert not sent: ${cause}`);
  });
});
console.log("Watching for dead jobs");
