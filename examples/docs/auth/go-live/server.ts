import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { auth } from "./auth";

// 8. The proxy in front of you: a load balancer on
// your own network here. Use your host's addresses.
const app = new BunHttpAdapter(0, {
  trustProxy: ["10.0.0.0/8"],
});
mountAuth(app, auth);

await app.listen(Number(Bun.env.PORT ?? 3000));
