import type { INestApplication } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { AppModule } from "./app.module";
import { connect } from "./ws-client";
import "reflect-metadata";

let app: INestApplication;
let url: string;

beforeAll(async () => {
  const adapter = new BunHttpAdapter();
  app = await NestFactory.create(AppModule, adapter, {
    logger: ["error", "warn"],
  });
  app.useWebSocketAdapter(adapter.webSocketAdapter);
  await app.listen(0); // any free port
  url = `${(await app.getUrl()).replace("http", "ws")}/chat`;
});

afterAll(() => app.close());

test("welcomes a new connection", async () => {
  const ada = await connect(url);
  expect(await ada.next()).toEqual(["welcome", "Hello"]);
  await ada.close();
});

test("sends what one says to everyone in the room", async () => {
  const ada = await connect(url);
  const grace = await connect(url);
  await ada.next(); // the welcome
  await grace.next();

  ada.send("say", "Lunch is ready");
  expect(await ada.next()).toEqual(["said", "Lunch is ready"]);
  expect(await grace.next()).toEqual(["said", "Lunch is ready"]);

  await ada.close();
  await grace.close();
});
