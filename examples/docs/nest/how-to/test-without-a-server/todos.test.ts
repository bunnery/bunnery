import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { AppModule } from "./app.module";
import { MailService } from "./mail.service";

const sent: string[] = [];
const fakeMail = { send: async (to: string) => void sent.push(to) };

const adapter = new BunHttpAdapter();
let app: INestApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(fakeMail)
    .compile();
  app = moduleRef.createNestApplication(adapter, { logger: false });
  await app.init(); // no listen(): no port is opened
});

afterAll(() => app.close());

const json = { "Content-Type": "application/json" };

test("adds a todo and mails its owner", async () => {
  const answer = await adapter.fetch("/todos", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ title: "Write docs" }),
  });
  expect(answer.status).toBe(201);
  expect(await answer.json()).toEqual({ id: 1, title: "Write docs" });
  expect(sent).toEqual(["ada@example.com"]);
});

test("refuses a todo with no title", async () => {
  const answer = await adapter.fetch("/todos", {
    method: "POST",
    headers: json,
    body: "{}",
  });
  expect(answer.status).toBe(400);
});

test("sees the caller's address", async () => {
  const answer = await adapter.fetch("/todos/whoami", {
    remoteAddress: "203.0.113.7",
  });
  expect(await answer.json()).toEqual({ ip: "203.0.113.7" });
});
