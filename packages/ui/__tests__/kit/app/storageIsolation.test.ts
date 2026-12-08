/**
 * The harness empties both web storages between tests (#1074). Each test
 * below asserts that it starts with nothing stored and then stores
 * something, so whichever runs second, in any `--randomize` order, sees what
 * the first one left unless the harness cleared it.
 */
import { describe, expect, it } from "bun:test";
import { setupDom } from "./dom";

setupDom();

/** The storages the harness must clear, by their `window` names. */
const STORAGES = ["localStorage", "sessionStorage"] as const;

/** Asserts both storages are empty, then writes one entry to each. */
function startsEmptyThenStores(tag: string): void {
  for (const storage of STORAGES) {
    expect({ storage, length: window[storage].length }).toEqual({
      storage,
      length: 0,
    });
    window[storage].setItem(`left-by-${tag}`, "1");
  }
}

describe("the harness between tests", () => {
  it("leaves no storage behind (first)", () => {
    startsEmptyThenStores("first");
  });

  it("leaves no storage behind (second)", () => {
    startsEmptyThenStores("second");
  });

  it("leaves no storage behind (third)", () => {
    startsEmptyThenStores("third");
  });
});
