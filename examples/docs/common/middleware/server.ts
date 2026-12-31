import { BunHttpAdapter } from "@bunnery/common";

declare module "@bunnery/common" {
  interface BunLocals {
    /** The signed-in user, set by the authentication middleware. */
    user?: string;
  }
}

const app = new BunHttpAdapter();
let count = 0;

// Runs first, for every request.
app.use((req, res, next) => {
  count++;
  res.set("X-Request-Number", String(count));
  next();
});

// Runs only for paths that start with /admin.
app.use("/admin", (req, res, next) => {
  if (req.get("authorization") !== "Bearer letmein") {
    res.status(401).json({ error: "Sign in first" });
    return;
  }
  res.locals.user = "Ada";
  next();
});

app.get("/", (req, res) => {
  res.send("Anyone can see this");
});

app.get("/admin/stats", (req, res) => {
  res.send(`Hello ${String(res.locals.user)}`);
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
