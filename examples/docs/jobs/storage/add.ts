import { BunQueue } from "@kingsleyweb/bun-jobs";

const emails = new BunQueue("emails", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

await emails.add("welcome", { to: "ada@example.com" });
const waiting = await emails.count("waiting");
console.log(`Jobs waiting: ${waiting}`);

await emails.close();
