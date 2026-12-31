import process from "node:process";
import { handler, jobs } from "./handler";

// Add three jobs, as your app would.
const emails = jobs.queue<{ to: string }>("emails");
for (const to of ["ada@example.com", "lin@example.com"]) {
  await emails.add("welcome", { to });
}
await emails.add("welcome", { to: "sam@example.com" });

// Call the handler as Lambda would, with the seconds
// left given on the command line: 60 by default.
const seconds = Number(process.argv[2] ?? 60);
const ends = Date.now() + seconds * 1000;
const context = { getRemainingTimeInMillis: () => ends - Date.now() };
const result = await handler({}, context);
console.log(`Stopped: ${result.reason}`);
console.log(`Completed ${result.completed}, exit code ${result.code}`);
await jobs.close();
