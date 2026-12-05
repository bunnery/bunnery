import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

app.ws(
  "/chat/:room",
  (req, res, next) => {
    if (!req.cookies?.session) {
      res.status(401).send("Sign in first");
      return; // the connection is never opened
    }
    next();
  },
  {
    message(ws, message) {
      ws.send(message);
    },
  },
);

await app.listen(3000);
