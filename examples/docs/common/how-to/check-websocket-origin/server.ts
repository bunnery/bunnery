import type {
  BunRequest,
  RouterMiddlewareHandler as Middleware,
} from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";

// The pages allowed to open a socket: your own site.
const pages = new Set(["https://bakery.example.com"]);
// Who each session cookie belongs to. A real app asks
// its session store.
const sessions = new Map([["s-ada-1", "ada"]]);

function visitor(req: BunRequest) {
  const id = req.cookies?.session;
  if (typeof id !== "string") return undefined;
  return sessions.get(id);
}

// Refuses a page of another site. A script, or an app
// that is not a browser, sends no Origin.
const ownPages: Middleware = (req, res, next) => {
  const origin = req.get("origin");
  if (!origin || pages.has(origin)) return next();
  res.status(403).send("Not from this site");
};

const signedIn: Middleware = (req, res, next) => {
  if (visitor(req)) return next();
  res.status(401).send("Sign in first");
};

const app = new BunHttpAdapter<{ name: string }>();

app.ws(
  "/orders",
  ownPages,
  signedIn,
  {
    open(ws) {
      ws.send(`hello ${ws.data.custom.name}`);
    },
    message(ws, order) {
      ws.send(`order taken: ${String(order)}`);
    },
  },
  // Runs once both checks passed.
  {
    onUpgrade(req) {
      return { custom: { name: visitor(req)! } };
    },
  },
);

await app.listen(3000);
console.log(`Listening on ${app.url}`);
