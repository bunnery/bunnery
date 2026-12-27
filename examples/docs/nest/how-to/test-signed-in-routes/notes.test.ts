import type { INestApplication } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { AppModule } from "./app.module";
import "reflect-metadata";

const adapter = new BunHttpAdapter();
let app: INestApplication;

beforeAll(async () => {
  app = await NestFactory.create(AppModule, adapter, {
    logger: ["error", "warn"],
  });
  await app.init();
});

afterAll(() => app.close());

/** Signs a new user up, and returns their session cookie. */
async function signUp(email: string) {
  const answer = await adapter.fetch("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Test user",
      email,
      password: "correct horse battery staple",
    }),
  });
  expect(answer.status).toBe(200);
  return answer.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

test("refuses a visitor who has not signed in", async () => {
  const answer = await adapter.fetch("/notes");
  expect(answer.status).toBe(401);
});

test("shows a signed-in user their own notes", async () => {
  const cookie = await signUp("ada@example.com");
  const answer = await adapter.fetch("/notes", {
    headers: { cookie },
  });
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({
    owner: "ada@example.com",
    notes: [],
  });
});
