/**
 * What the adapter logs for a body that does not parse: never the body, and
 * in production neither the stack nor the parser's reason.
 *
 * ```bash
 * bun 04-request/broken-body-log.ts
 * ```
 *
 * - A body declared JSON that does not parse is refused with `400` before the
 *   route runs, and logged at `warn` (the caller's mistake, not the code's).
 * - The error keeps the text in `err.body` for an error handler, as
 *   body-parser's does, but the adapter's log leaves it out: a broken sign-in
 *   does not put its password in the log.
 * - Under `NODE_ENV=production` the warning reads `SyntaxError: the request
 *   body does not parse`, without the stack or the parser's reason (which can
 *   quote the body: `Unexpected identifier "…"`). Outside production the
 *   stack and the reason stay. Under `NODE_ENV=test` nothing is logged.
 */
import { BunHttpAdapter, createTestLogger } from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The log of a body that does not parse");

/** A password-shaped placeholder, never a real secret. */
const PLANTED = "demo-password-not-a-real-secret";

/** A sign-in whose closing brace is missing, and one whose password is not quoted. */
const BROKEN = [
  `{"user":"ada","password":"${PLANTED}"`,
  `{"user":"ada","password": ${PLANTED}}`,
];

/** Sends the broken sign-ins under `env` and returns what was logged. */
async function signInsUnder(env: string) {
  const previous = Bun.env.NODE_ENV;
  Bun.env.NODE_ENV = env;
  const app = new BunHttpAdapter(0);
  const { logger, events } = createTestLogger();
  app.setLogger(logger);
  app.post("/sign-in", (_req, res) => res.json({ ok: true }));
  const statuses: number[] = [];
  try {
    for (const body of BROKEN) {
      const response = await app.fetch("/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      statuses.push(response.status);
    }
  } finally {
    Bun.env.NODE_ENV = previous;
    await app.close();
  }
  const printed = events.map((event) => Bun.inspect(event)).join("\n");
  return { statuses, events, printed, leaks: printed.includes(PLANTED) };
}

step("in production");
const production = await signInsUnder("production");
checkEqual("both refused with 400", production.statuses, [400, 400]);
checkEqual(
  "both logged at warn",
  production.events.map((event) => event.level),
  ["warn", "warn"],
);
show("the warning's error", production.events[0]?.error?.stack);
checkEqual(
  "the parser's reason and the stack left out",
  production.events.map((event) => event.error?.stack),
  [
    "SyntaxError: the request body does not parse",
    "SyntaxError: the request body does not parse",
  ],
);
checkEqual("the password is not in the log", production.leaks, false);
check(
  "what the refusal was is still there (status, type)",
  production.printed.includes("entity.parse.failed"),
);

step("in development");
const development = await signInsUnder("development");
checkEqual("the password is not in the log", development.leaks, false);
check(
  "the parser's reason stays",
  development.events[0]?.error?.message.startsWith("JSON Parse error") === true,
);
check(
  "the stack stays",
  development.events[0]?.error?.stack?.includes("\n    at ") === true,
);

step("under NODE_ENV=test");
const testRun = await signInsUnder("test");
checkEqual("nothing logged", testRun.events.length, 0);

summary();
