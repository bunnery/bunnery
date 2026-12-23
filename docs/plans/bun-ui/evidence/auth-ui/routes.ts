// Probe 1: every route better-auth 1.7.27 serves with the fixture's plugins,
// its method, and whether the open-api document lists it; and what the
// instance tells a caller about itself through `auth.options` (the source a
// UI config endpoint would read). Run: bun docs/plans/bun-ui/evidence/auth-ui/routes.ts
import { makeAuth } from "./fixture";

const auth = makeAuth();
const rows: string[] = [];
for (const [name, endpoint] of Object.entries(auth.api)) {
  const ep = endpoint as { path?: string; options?: { method?: string | string[]; metadata?: { SERVER_ONLY?: boolean; isAction?: boolean } } };
  if (!ep.path) continue;
  const method = ep.options?.method;
  const serverOnly = ep.options?.metadata?.SERVER_ONLY ? " (server only)" : "";
  rows.push(`${String(Array.isArray(method) ? method.join("|") : method).padEnd(10)} ${ep.path.padEnd(48)} ${name}${serverOnly}`);
}
rows.sort((a, b) => a.slice(11).localeCompare(b.slice(11)));
console.log(`better-auth ${(await import("better-auth/package.json")).version}: ${rows.length} endpoints`);
for (const row of rows) console.log(row);

const doc = (await auth.api.generateOpenAPISchema()) as { paths: Record<string, unknown> };
console.log(`\nopen-api document: ${Object.keys(doc.paths).length} paths`);

console.log("\nplugin ids:", auth.options.plugins?.map((p) => p.id).join(", "));
console.log("social providers:", Object.keys(auth.options.socialProviders ?? {}).join(", "));
const ep = auth.options.emailAndPassword!;
console.log("emailAndPassword:", JSON.stringify({ enabled: ep.enabled, requireEmailVerification: ep.requireEmailVerification, min: ep.minPasswordLength, max: ep.maxPasswordLength, reset: typeof ep.sendResetPassword }));
console.log("additionalFields:", JSON.stringify(auth.options.user?.additionalFields));
const ctx = await auth.$context;
console.log("context.socialProviders ids:", ctx.socialProviders.map((p) => p.id).join(", "));
console.log("context.trustedOrigins:", JSON.stringify(ctx.trustedOrigins));
console.log("context.options.basePath:", ctx.options.basePath, "baseURL:", ctx.baseURL);
console.log("user table fields (getTables):", Object.keys(ctx.tables.user.fields).join(", "));
