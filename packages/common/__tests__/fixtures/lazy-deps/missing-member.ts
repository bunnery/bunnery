/**
 * Run as its own `bun test` process by `strictHelpers.test.ts`: a module
 * mock is process-wide, so it must not reach any other test file.
 */
import { expect, mock, test } from "bun:test";

void mock.module("tldts", () => ({ notParse: () => null }));
void mock.module("busboy", () => ({ default: 1 }));

test("a module without a member it uses is refused, naming the member", async () => {
  const { loadBusboy, loadTldts } = await import("../../../lib/utils/lazyDeps");
  expect(() => loadTldts()).toThrow(
    new TypeError('tldts did not load as expected: it has no function "parse"'),
  );
  expect(() => loadBusboy()).toThrow(
    new TypeError(
      'busboy did not load as expected: it has no function "busboy"',
    ),
  );
});
