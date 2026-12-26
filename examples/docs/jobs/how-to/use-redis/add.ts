import { emails } from "./queue";

for (const name of ["ada", "lin"]) {
  const to = `${name}@example.com`;
  // An id you choose: adding the same one twice adds once.
  await emails.add("welcome", { to }, { jobId: `welcome-${name}` });
}
console.log(`Waiting: ${await emails.count("waiting")}`);
await emails.close();
