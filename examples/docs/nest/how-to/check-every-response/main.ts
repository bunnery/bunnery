import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();

// Every answer, an error page's included, carries these headers.
adapter.addBeforeWriteHook(({ headers }) => {
  headers.set("x-content-type-options", "nosniff");
  headers.set("cache-control", "no-store");
});

// A redirect may only go to this site: anything else is refused.
adapter.addBeforeWriteHook(({ phase, status, headers }) => {
  const location = headers.get("location");
  if (
    phase === "response" &&
    status >= 300 &&
    status < 400 &&
    location !== null
  ) {
    if (!location.startsWith("/"))
      throw new Error(`redirect to ${location} refused`);
  }
});

const app = await NestFactory.create(AppModule, adapter, {
  logger: ["warn"],
});
await app.listen(3000);
console.log(`Listening on ${await app.getUrl()}`);
