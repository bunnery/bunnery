import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
await app.init();

const tries = [
  { email: "ada@example.com", age: 36 },
  { email: "ada", age: 9 },
];
for (const body of tries) {
  const answer = await adapter.fetch("/signups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  console.log(answer.status, await answer.text());
}
await app.close();
