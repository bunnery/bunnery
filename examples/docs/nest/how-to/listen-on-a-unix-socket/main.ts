import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

// A socket file in the folder the app starts in. In production, a path
// such as /run/my-app/app.sock that nginx is told about.
const socket = "app.sock";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
// On Ctrl+C or a stop, close the app, which removes the socket file.
app.enableShutdownHooks();
await app.listen(socket);
console.log(`Listening on ${await app.getUrl()}`);
const address = adapter.address();
console.log(`address(): ${typeof address === "string" ? address : "a port"}`);
