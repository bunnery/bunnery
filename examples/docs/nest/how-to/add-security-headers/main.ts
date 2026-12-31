import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});

// Images may also come from one other site.
const images = ["'self'", "https://images.example.com"];
app.useSecurityHeaders({
  contentSecurityPolicy: { directives: { imgSrc: images } },
});

// A header of your own, on every answer.
const permissions = "camera=(), microphone=(), geolocation=()";
adapter.addBeforeWriteHook((context) => {
  context.headers.set("permissions-policy", permissions);
});

await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
