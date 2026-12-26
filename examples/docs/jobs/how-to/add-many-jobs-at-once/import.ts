import { BunQueue } from "@bunnery/jobs";

interface Contact {
  line: number;
  email: string;
}

// A file you were sent: one contact a line.
const file = `ada@example.com
lin@example.com
sam@example.com
kim@example.com
joe@example.com`;
const rows: Contact[] = file
  .split("\n")
  .map((email, index) => ({ line: index + 1, email }));

const imports = new BunQueue<Contact>("imports", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

// One call for every row. Each id comes from the row,
// so importing the same file again adds nothing new.
const added = await imports.addBulk(
  rows.map((row) => ({
    name: "import-contact",
    data: row,
    opts: { jobId: `contacts-line-${row.line}` },
  })),
);

const fresh = added.filter((job) => job.wasAdded).length;
console.log(`Added ${fresh} of ${rows.length} rows`);
const waiting = await imports.count("waiting");
console.log(`Waiting: ${waiting}`);
await imports.close();
