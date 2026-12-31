import type { TestingModule } from "@nestjs/testing";
import { BunJobsTestingModule, runJob } from "@bunnery/nest/jobs/testing";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { EmailsModule } from "./emails.module";
import { MailService } from "./mail.service";
import "reflect-metadata";

/** Every email the app tried to send, instead of sending it. */
const outbox: string[] = [];
const fakeMail = {
  send: async (to: string) => {
    outbox.push(to);
  },
};

/** A logger that prints nothing. */
const quiet = { log() {}, warn() {}, error() {} };

let app: TestingModule;

beforeAll(async () => {
  const testing = await Test.createTestingModule({
    imports: [BunJobsTestingModule.forRoot(), EmailsModule],
  })
    .overrideProvider(MailService)
    .useValue(fakeMail)
    // NestJS logs each failed attempt; the second test fails on purpose.
    .setLogger(quiet)
    .compile();
  app = await testing.init();
});

afterAll(() => app.close());

test("sends a welcome email", async () => {
  const job = await runJob(app, "emails", "welcome", {
    to: "ada@example.com",
  });
  expect(job.state).toBe("completed");
  expect(job.result).toBe("welcomed ada@example.com");
  expect(outbox).toEqual(["ada@example.com"]);
});

test("gives up on an address that is not one", async () => {
  const data = { to: "ada" };
  const job = await runJob(app, "emails", "welcome", data, {
    attempts: 3,
  });
  expect(job.state).toBe("dead");
  expect(job.attempts).toBe(3);
  expect(job.error?.message).toBe("Not an email address: ada");
});
