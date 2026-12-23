// Probe 5: what each plugin object exposes on `auth.options.plugins` for a
// description of the instance to read: its id and the names of its options
// (values are not printed: some are secrets or functions).
// Run: bun docs/plans/bun-ui/evidence/auth-ui/plugin-options.ts
import { captcha } from "better-auth/plugins";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { makeAuth } from "./fixture";

const describe = (plugins: ReadonlyArray<{ id: string; options?: unknown }>) => {
  for (const plugin of plugins) {
    const options = plugin.options as Record<string, unknown> | undefined;
    const keys = options ? Object.entries(options).map(([k, v]) => `${k}:${typeof v}`).join(", ") : "(no options object)";
    console.log(`${plugin.id.padEnd(14)} ${keys}`);
  }
};
describe(makeAuth().options.plugins ?? []);
const withCaptcha = betterAuth({
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  secret: "probe-secret-not-a-real-secret-0123456789",
  plugins: [captcha({ provider: "cloudflare-turnstile", secretKey: "probe-not-a-secret" })],
});
describe(withCaptcha.options.plugins ?? []);
