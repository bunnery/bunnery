import type { BunRequest, BunResponse, LogEvent } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { describeAuth, describeAuthHandler } from "@bunnery/auth/ui";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";
import { signInPage } from "./page";

// Describe the instance once, at start-up, and print a short
// line for each setting @bunnery/auth warns about.
const options = {
  logger: (event: LogEvent) => {
    console.log(`Warning: ${String(event.fields.warning)}`);
  },
};
await describeAuth(auth, options);

const app = new BunHttpAdapter();
mountAuth(app, auth);

// For a page that draws itself in the browser.
app.get("/auth/config.json", describeAuthHandler(auth, options));

// For a page the server draws.
app.get("/sign-in", async (_req: BunRequest, res: BunResponse) => {
  const description = await describeAuth(auth);
  res.type("html").send(signInPage(description));
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
