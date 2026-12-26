import { BunHttpAdapter, createLogger, validate } from "@bunnery/common";
import { z } from "zod";
import { env } from "./env";
import { Invalid } from "./schemas";
// bunnery:imports

/** A greeting. */
const Greeting = z.object({ message: z.string() });

/**
 * Builds the app: the adapter, then what it opens, then everything installed
 * on it, then the routes. Each call builds a fresh one, so every test starts
 * from a clean app and `bun run gen:client` reads the routes without starting
 * a server.
 */
export async function createApp(): Promise<BunHttpAdapter> {
  const app = new BunHttpAdapter(0, {
    logger: createLogger({ level: env.LOG_LEVEL, name: "app" }),
    ...(env.TRUST_PROXY ? { trustProxy: env.TRUST_PROXY } : {}),
  });
  // bunnery:open
  // bunnery:install

  app.get(
    "/health",
    validate({}, { responses: { 200: z.object({ ok: z.literal(true) }) } }),
    (_req, res) => {
      res.json({ ok: true });
    },
  );

  app.get(
    "/hello/:name",
    validate(
      {
        params: z.object({ name: z.string().min(1).max(64) }),
        query: z.object({ shout: z.enum(["true", "false"]).optional() }),
      },
      // "respond": a request the schemas refuse gets the 400 `Invalid` describes.
      { onFailure: "respond", responses: { 200: Greeting, 400: Invalid } },
    ),
    (req, res) => {
      const message = `Hello, ${req.params.name}!`;
      res.json({
        message: req.query.shout === "true" ? message.toUpperCase() : message,
      });
    },
  );

  return app;
}
