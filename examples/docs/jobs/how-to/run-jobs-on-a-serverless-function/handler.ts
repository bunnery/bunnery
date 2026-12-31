import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteContext, RemoteJob } from "@bunnery/jobs/remote";

// The same secret on both sides, 32 bytes or more.
const secret =
  process.env.BUN_JOBS_SECRET ?? "replace-me-with-32-random-characters";

const executor = createRemoteExecutor({
  secret,
  name: "thumbnails",
  handlers: {
    thumbnail: async (
      job: RemoteJob<{ width: number }>,
      ctx: RemoteContext,
    ) => {
      const { width } = job.data;
      ctx.signal.throwIfAborted();
      await job.log(`making a ${width}px thumbnail`);
      await Bun.sleep(50); // pretend to resize
      return { width, bytes: width * 12 };
    },
  },
});

// What Deno, Cloudflare Workers and Bun.serve all call:
// a Request in, a Response out.
export default { fetch: executor };
