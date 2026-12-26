import { ConfigError, nextCronDate, parseCron } from "@bunnery/jobs";

// What a user typed into a settings form.
const inputs = ["30 8 * * 1-5", "0 25 * * *", "*/15 * * * * *"];

for (const input of inputs) {
  try {
    parseCron(input);
    console.log(`"${input}": valid`);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.log(`"${input}": ${error.message}`);
  }
}

// The next three runs of 8:30 on weekdays, in London, from a
// fixed moment, so this prints the same each time.
const from = new Date("2026-03-26T12:00:00Z"); // a Thursday
let at: Date | null = from;
for (let n = 0; n < 3 && at; n++) {
  at = nextCronDate("30 8 * * 1-5", at, { tz: "Europe/London" });
  console.log(at?.toISOString());
}
