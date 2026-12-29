import { z } from "zod";

// What certs.ts wrote, read back.
const Pair = z.object({ cert: z.string(), key: z.string() });
const Certs = z.object({
  ca: z.string(),
  server: Pair,
  agent: Pair,
  other: Pair,
  agentThumbprint: z.string(),
});
const file = Bun.file("certs.json");
export const certs = Certs.parse(await file.json());
