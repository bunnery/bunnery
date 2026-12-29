import type { INestApplication } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { AppModule } from "./app.module";
import { NotesService } from "./notes.service";
import "reflect-metadata";

const adapter = new BunHttpAdapter();
let app: INestApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(NotesService)
    .useValue({ notesOf: async () => ["Buy milk"] })
    .compile();
  app = moduleRef.createNestApplication(adapter, {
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

test("shows a signed-in user the notes the fake keeps", async () => {
  const cookie = await signUp("ada@example.com");
  const answer = await adapter.fetch("/notes", { headers: { cookie } });
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({
    owner: "ada@example.com",
    notes: ["Buy milk"],
  });
});

test("refuses a visitor who has not signed in", async () => {
  const answer = await adapter.fetch("/notes");
  expect(answer.status).toBe(401);
});

test("refuses a blocked address before NestJS sees it", async () => {
  const answer = await adapter.fetch("/notes", {
    remoteAddress: "203.0.113.7",
  });
  expect(answer.status).toBe(403);
});
