import { mcaptcha } from "./mcaptcha";

// A stand-in for an mCaptcha instance: "good" passes, once.
const used = new Set<string>();
const instance = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const { token } = (await request.json()) as { token: string };
    const valid = token === "good" && !used.has(token);
    used.add(token);
    return Response.json({ valid });
  },
});

const provider = mcaptcha({
  instance: instance.url.origin,
  siteKey: "my-site-key",
  secret: "my-secret",
});
const context = { client: "203.0.113.5", risk: 0, hostname: "localhost" };

for (const token of ["good", "good", "forged", ""]) {
  const result = await provider.assess(token, {}, context);
  const verdict = result.ok ? "passed" : `failed: ${result.reason}`;
  console.log(`${JSON.stringify(token)}: ${verdict}`);
}

await instance.stop();
