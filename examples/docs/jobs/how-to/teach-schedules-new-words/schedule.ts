import { BunJobs } from "@bunnery/jobs";
import { companyCalendar } from "./parser";

const jobs = new BunJobs({
  namespace: "payroll",
  driver: { type: "memory" },
  dateParser: companyCalendar,
});
jobs.define("runPayroll", () => "paid");
jobs.define("closeBooks", () => "closed");

const time = (ms: number) => {
  const date = new Date(ms);
  const hour = String(date.getHours()).padStart(2, "0");
  return `day ${date.getDate()} at ${hour}:00`;
};
const lastDay = (ms: number) => new Date(ms + 86_400_000).getDate() === 1;

// One job, on a word of your own.
const payroll = await jobs.run("runPayroll").on("payday").start();
console.log(`payday: ${time(payroll.runAt ?? 0)}`);

const books = await jobs.run("closeBooks").on("month end").start();
console.log(`month end: last day of the month, ${lastDay(books.runAt ?? 0)}`);

// A series that starts on one: the interval, then the word.
await jobs
  .schedule("runPayroll")
  .every("every 2 weeks from payday")
  .withOptions({ repeatKey: "fortnightly-payroll" })
  .start();
const [series] = await jobs.queue("jobs").listRepeatables();
console.log(`every ${(series?.every ?? 0) / 86_400_000} days`);
console.log(`first run: ${time(series?.nextRunAt ?? 0)}`);
await jobs.close();
