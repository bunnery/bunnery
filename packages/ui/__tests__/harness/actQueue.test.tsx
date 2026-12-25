/**
 * A test that leaves React's act() queue open fails, in that test. When a
 * callback passed to act() throws, React keeps the queue set, and every
 * later render outside act() is queued there and never runs: seed 8136 of
 * the kit's serial run had a mount wait for ever in a later file
 * (`localePicker.test.tsx`), after `i18n.test.tsx` checked a refused mount
 * inside act(). The harness's `afterEach` now checks the queue first.
 */
import { expect, it } from "bun:test";
import { act, render, setupDom } from "../jobs/app/dom";
import { assertActQueueClosed } from "./dom";

setupDom();

it("passes a test whose act() calls all closed", () => {
  act(() => {
    render(<p>rendered</p>);
  });
  expect(() => assertActQueueClosed()).not.toThrow();
});

it("fails a test whose act() callback threw, and closes the queue (negative control)", () => {
  expect(() =>
    act(() => {
      throw new TypeError("refused");
    }),
  ).toThrow("refused");
  expect(() => assertActQueueClosed()).toThrow(
    "this test left React's act() queue open",
  );
  // Closed by the check, so the next test starts clean.
  expect(() => assertActQueueClosed()).not.toThrow();
});
