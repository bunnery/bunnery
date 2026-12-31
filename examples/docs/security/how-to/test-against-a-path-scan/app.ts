import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";

// Your app, made by a function. A test passes its own
// clock, and can leave the defences out for a control.
export async function makeApp(options: {
  now: () => number;
  defences: boolean;
}) {
  const quiet = () => {};
  const app = new BunHttpAdapter(0, { logger: quiet });
  if (options.defences) {
    const security = createSecurity({
      policy: {
        presets: { not_found_per_minute: "enforce" },
        requestRules: { managed: { mode: "enforce" } },
      },
      now: options.now,
      logger: quiet,
    });
    await installSecurity(app, security, { logger: quiet });
  }
  app.get("/", (_req, res) => res.send("Home"));
  app.get("/blog/:slug", (_req, res) => res.send("A post"));
  return app;
}
