import type { BunRequest, RouterErrorMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";

// No rules: this app only needs the answer checks.
const policy = {};
const security = createSecurity<BunRequest>({ policy });

const app = new BunHttpAdapter();
// scrub: "production" is the default.
await installSecurity(app, security);

app.get("/orders", () => {
  throw new Error("Database password rejected");
});

// An error handler that sends the whole error back,
// as many apps do while they are being written.
const sendError: RouterErrorMiddlewareHandler = (error, _req, res, _next) => {
  const { message, stack } =
    error instanceof Error ? error : new Error("Unknown");
  res.status(500).json({ message, stack });
};
app.use(sendError);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
