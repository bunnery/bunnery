import { jobs } from "./pool-policy";

jobs.summonController("emails").on("summon", (event) => {
  console.log(`Summon: ${event.outcome}`);
});

const emails = jobs.queue("emails");
await emails.add("welcome", { to: "ada@example.com" });
console.log("Added a job");
