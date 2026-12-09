/** Express 5 on Bun. It parses neither XML nor multipart without another package. */
import type { ExpressStyle, Next, Req, Res } from "../shared";
import express from "express";
import { registerExpressStyle, serve } from "../shared";

export async function start(): Promise<number> {
  const app = express() as unknown as ExpressStyle & {
    listen: (
      port: number,
      cb: () => void,
    ) => { address: () => { port: number } };
  };
  type Middleware = (req: Req, res: Res, next: Next) => void;
  const mod = express as unknown as {
    json: () => Middleware;
    urlencoded: (o: object) => Middleware;
    raw: (o: object) => Middleware;
    text: (o: object) => Middleware;
  };
  app.use("/json", mod.json());
  app.use("/form", mod.urlencoded({ extended: false }));
  app.use("/binary", mod.raw({ type: "application/octet-stream" }));
  app.use("/text", mod.text({ type: "text/plain" }));
  const body = (req: Req) => (req as unknown as { body: unknown }).body;
  app.post("/form", (req, res) => res.json(body(req)));
  app.post("/binary", (req, res) =>
    res.json({ size: (body(req) as Uint8Array).length }),
  );
  app.post("/text", (req, res) =>
    res.json({ length: (body(req) as string).length }),
  );
  registerExpressStyle(app, "/assets/*splat");
  return await new Promise<number>((resolve) => {
    const server = app.listen(0, () => resolve(server.address().port));
  });
}

if (import.meta.main) {
  await serve(start);
}
