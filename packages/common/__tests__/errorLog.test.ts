/**
 * `loggedError()`: what the adapters log for an error nothing handled.
 */
import { describe, expect, it } from "bun:test";
import { loggedError } from "../lib/utils/errorLog";

/** A refusal shaped like body-parser's, carrying the body's text. */
function refusal() {
  return Object.assign(
    new SyntaxError('JSON Parse error: Unexpected identifier "x"'),
    {
      status: 400,
      type: "entity.parse.failed",
      body: "{x}",
    },
  );
}

describe("loggedError()", () => {
  it("returns a value that is not an Error, or an Error with nothing to leave out, as it is", () => {
    const plain = { status: 400 };
    expect(loggedError(plain, 400, "production")).toBe(plain);
    expect(loggedError("thrown", 500, "production")).toBe("thrown");
    const crash = new Error("boom");
    expect(loggedError(crash, 500, "production")).toBe(crash);
    expect(loggedError(crash, 400, "development")).toBe(crash);
  });

  it("copies an Error without its body, and leaves the error whole", () => {
    const error = refusal();
    const logged = loggedError(error, 400, "development");
    expect(logged).not.toBe(error);
    expect(Object.hasOwn(logged, "body")).toBe(false);
    expect(logged).toMatchObject({
      name: "SyntaxError",
      status: 400,
      type: "entity.parse.failed",
    });
    expect(logged instanceof Error ? logged.stack : "").toBe(error.stack);
    expect(error.body).toBe("{x}");
  });

  it("in production, a 4xx without its stack, and a parse refusal without its reason", () => {
    const logged = loggedError(refusal(), 400, "production");
    expect(logged instanceof Error ? logged.stack : "").toBe(
      "SyntaxError: the request body does not parse",
    );
    const other = loggedError(
      Object.assign(new Error("Not Found"), { status: 404 }),
      404,
      "production",
    );
    expect(other instanceof Error ? other.stack : "").toBe("Error: Not Found");
  });

  it("keeps a non-enumerable property (the error's req) hidden, and the cause outside production", () => {
    const error = refusal();
    const request = { path: "/sign-in" };
    Object.defineProperty(error, "req", { value: request, enumerable: false });
    Object.defineProperty(error, "cause", {
      value: "upstream",
      enumerable: false,
    });
    const logged = loggedError(error, 400, "development");
    expect(Object.getOwnPropertyDescriptor(logged, "req")?.value).toBe(request);
    expect(Object.keys(logged)).not.toContain("req");
    expect(logged instanceof Error ? logged.cause : undefined).toBe("upstream");
    const quiet = loggedError(error, 400, "production");
    expect(Object.hasOwn(quiet, "cause")).toBe(false);
  });
});
