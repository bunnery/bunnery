import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

// No HTTP server: an application context is enough to watch.
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ["error", "warn"],
});
app.enableShutdownHooks();
console.log("watching the mail service's failures");
