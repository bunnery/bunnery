import { BunRouter } from "@bunnery/common";

export const admin = new BunRouter();

admin.use((req, res, next) => {
  if (req.get("Authorization") !== "Bearer replace-me") {
    res.status(401).json({ error: "admins only" });
    return;
  }
  next();
});

admin.get("/stats", (req, res) => {
  res.json({ users: 42, base: req.baseUrl });
});
