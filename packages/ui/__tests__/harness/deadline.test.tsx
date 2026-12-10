/**
 * A DOM test file's tests outlast their own waits: `setupDom()` sets their
 * deadline above `LOADED`, so a page-level wait that runs out fails with its
 * own error, the page printed. Under bun:test's five-second default, the
 * test was cut off at the moment its wait ran out, with no error but the
 * timeout.
 */
import { expect, it } from "bun:test";
import { LOADED, page, render, setupDom } from "../jobs/app/dom";

setupDom();

it("a page-level wait that runs out fails with its own error, the page printed, not the test's timeout", async () => {
  render(<p>the only thing on the page</p>);
  const started = Date.now();
  const error: unknown = await page()
    .findByTestId("never-rendered", {}, LOADED)
    .then(
      () => undefined,
      (failure: unknown) => failure,
    );
  expect(Date.now() - started).toBeGreaterThanOrEqual(LOADED.timeout);
  expect(error).toBeInstanceOf(Error);
  const { message } = error as Error;
  expect(message).toContain(
    'Unable to find an element by: [data-testid="never-rendered"]',
  );
  expect(message).toContain("the only thing on the page");
});
