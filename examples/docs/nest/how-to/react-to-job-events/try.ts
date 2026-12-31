import { BunJobs } from "@bunnery/jobs";

// Another process, with no NestJS, on the app's folder.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "file", root: "./jobs" },
  publishEvents: true,
});
const emails = jobs.queue("emails");
const gone = "old@gone.example.com";
await emails.add("welcome", { to: "ada@example.com" });
await emails.add("welcome", { to: gone });
await jobs.close();

await Bun.sleep(1500); // time for the app to run them
const heard = await fetch("http://localhost:3000/events");
console.log(await heard.json());
