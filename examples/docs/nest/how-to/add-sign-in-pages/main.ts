import "reflect-metadata";
import type { AppAuth } from "./auth";
import { BunHttpAdapter } from "@bunnery/nest";
import { AUTH } from "@bunnery/nest/auth";
import { authUi } from "@bunnery/ui/auth";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app/app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});

// The pages, for the instance AuthModule serves. They are not controllers:
// the guard leaves them alone, since nobody is signed in on a sign-in page.
const ui = authUi({
  auth: app.get<AppAuth>(AUTH),
  basePath: "/auth",
  afterSignIn: "/me",
});
adapter.use(ui.basePath, ui.router);

await app.listen(3000);
// Where to send someone who must sign in first: back to /me afterwards.
console.log(`Open http://localhost:3000${ui.links.signIn("/me")}`);
