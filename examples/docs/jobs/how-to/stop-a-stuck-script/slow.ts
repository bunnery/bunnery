import { defineHandler } from "@bunnery/jobs";

// A script that hangs: it waits on something that never
// answers, and never looks at its signal.
export default defineHandler(async () => {
  await new Promise(() => {});
});
