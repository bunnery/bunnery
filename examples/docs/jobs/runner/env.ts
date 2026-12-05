import { BunRunner } from "@kingsleyweb/bun-jobs";

export const runner = new BunRunner({
  id: "cleanup",
  namespace: "my-app",
  file: new URL("./cleanup.ts", import.meta.url),
  spawn: { passEnv: ["DATABASE_URL"] },
});
