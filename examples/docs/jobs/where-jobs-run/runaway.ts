import { defineProcessor } from "@bunnery/jobs";

// A bug: a loop that never ends and never checks its signal.
export default defineProcessor(() => {
  for (;;) {
    // spins forever
  }
});
