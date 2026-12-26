import { letters } from "./queue";

const dead = await letters.list("waiting");
for (const letter of dead) {
  const { id, failedReason } = letter.data;
  console.log(`${id}: ${failedReason.message}`);
}
await letters.close();
