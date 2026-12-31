import { BunRouter } from "@bunnery/common";

// Mounted in place of v1 once nobody calls it.
export const retired = new BunRouter();

retired.use((req, res) => {
  res.set("Link", '</v2/books>; rel="successor-version"');
  res.status(410).json({ error: "v1 is retired: use /v2" });
});
