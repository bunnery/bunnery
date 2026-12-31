import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: false,
});
await app.init(); // no port: adapter.fetch() runs each request

const text = await adapter.fetch("/text");
console.log("text:", text.headers.get("content-type"));

const bytes = await adapter.fetch("/bytes");
console.log("bytes:", await bytes.text());

const query = await adapter.fetch("/query?a[b]=1");
console.log("query:", await query.text());

const cookie = await adapter.fetch("/cookie");
console.log("cookie:", cookie.headers.get("set-cookie"));
console.log("etag:", cookie.headers.get("etag"));

await app.close();
