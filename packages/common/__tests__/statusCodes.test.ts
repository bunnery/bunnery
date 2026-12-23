import { describe, expect, it } from "bun:test";
import { STATUS_CODES as nodeStatusCodes } from "node:http";
import { STATUS_CODES } from "../lib/utils/statusCodes";

describe("STATUS_CODES", () => {
  it("is node:http's table, entry for entry", () => {
    expect({ ...STATUS_CODES }).toEqual({ ...nodeStatusCodes });
  });

  it("cannot be changed", () => {
    expect(Object.isFrozen(STATUS_CODES)).toBe(true);
  });
});
