import { createCache, memoryDriver } from "@bunnery/cache";
import { z } from "zod";

// The shape this deploy reads. role is new, with a default.
const User = z.object({
  id: z.number(),
  name: z.string(),
  role: z.string().default("member"),
});

// One store, shared by an older deploy and this one.
const driver = memoryDriver();

// The older deploy wrote ids as strings, and no role.
const older = createCache({ driver });
await older.set("user:1", { id: "1", name: "Ada" });
await older.set("user:2", { id: 2, name: "Grace" });

// This deploy checks every user it reads.
const cache = createCache({
  driver,
  validate: { "user:*": User },
});

cache.on("error", (event) => {
  if (event.phase !== "validate") return;
  const issue = event.issues?.[0];
  console.log(`${event.key} failed: ${issue?.path} is wrong`);
});

// A value of the old shape is a miss, and is deleted.
const ada = await cache.get("user:1");
console.log(`user:1 reads as ${ada?.name ?? "a miss"}`);
console.log(`user:1 still stored: ${await older.has("user:1")}`);

// A value that passes is the schema's output: role is filled.
const grace = await cache.get("user:2");
console.log(`user:2 is ${grace?.name}, a ${grace?.role}`);

await older.close();
await cache.close();
