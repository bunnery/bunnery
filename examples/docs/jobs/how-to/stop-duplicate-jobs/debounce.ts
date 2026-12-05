import { BunQueue } from "@kingsleyweb/bun-jobs";

const search = new BunQueue<{ text: string }>("search", {
  namespace: "my-app",
  driver: { type: "memory" },
});

// Someone saves a document three times in a row.
for (const text of ["Hel", "Hello", "Hello, world"]) {
  await search.add(
    "reindex",
    { text },
    { debounce: { id: "doc-7", ttl: "5 seconds" } },
  );
}

const [job] = await search.list("delayed");
const delayed = await search.count("delayed");
console.log(`Jobs: ${delayed}`);
console.log(`It will index: ${job?.data.text}`);
await search.close();
