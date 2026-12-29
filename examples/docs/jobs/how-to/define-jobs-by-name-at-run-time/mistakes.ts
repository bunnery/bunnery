import { z } from "zod";
import { jobs } from "./jobs";
import { usePlugin } from "./plugins";

// Each line below is refused when the code is checked.
// The comment above each one says an error is expected
// there, so the check passes only while it is refused.
export async function mistakes() {
  // @ts-expect-error: define() takes only the map's names
  jobs.define("audit", () => "audited");
  const audit = usePlugin({
    name: "audit",
    schema: z.object({ action: z.string() }),
    run: (data) => data.action,
  });
  // @ts-expect-error: the schema says action is text
  await audit({ action: 42 });
}
