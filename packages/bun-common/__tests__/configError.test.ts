/**
 * `ConfigError` lives in bun-contract since kingsloob1/bun-node#966, so a
 * browser entry can throw it without bun-common; bun-common re-exports the
 * same class. These hold that it is one class across every spelling: an
 * error made through one is `instanceof` the class imported through any
 * other, both ways. The negative control is a look-alike class (same name,
 * same shape), which fails the check, so the check is about identity and not
 * structure.
 */
import { ConfigError as FromContractRoot } from "@kingsleyweb/bun-contract";
import { ConfigError as FromContractErrors } from "@kingsleyweb/bun-contract/lib/errors";
import { describe, expect, it } from "bun:test";
import { ConfigError as FromContractSubpath } from "../lib/contract/index";
import { ConfigError as FromErrors } from "../lib/errors";
import { ConfigError as FromRoot } from "../lib/index";

/** Every spelling a caller may import `ConfigError` by. */
const SPELLINGS = {
  "bun-common": FromRoot,
  "bun-common/lib/errors": FromErrors,
  "bun-common/contract": FromContractSubpath,
  "bun-contract": FromContractRoot,
  "bun-contract/lib/errors": FromContractErrors,
} as const;

/** A class shaped and named like `ConfigError`, but not it. */
class LookAlike extends Error {
  /** The offending values, as `ConfigError` has. */
  readonly details?: Record<string, unknown>;

  constructor(
    /** What is wrong. */
    message: string,
    /** The offending values. */
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ConfigError";
    if (details !== undefined) this.details = details;
  }
}

/** The pairs of spellings, `[thrown by, checked against]`, whose classes are not `instanceof`-compatible. */
function mismatches(
  classes: Record<string, new (message: string) => Error>,
): string[] {
  const out: string[] = [];
  for (const [from, Thrown] of Object.entries(classes)) {
    for (const [to, Checked] of Object.entries(classes)) {
      if (!(new Thrown("bad option") instanceof Checked)) {
        out.push(`${from} -> ${to}`);
      }
    }
  }
  return out;
}

describe("ConfigError is one class", () => {
  it("is the same binding under every spelling", () => {
    for (const Class of Object.values(SPELLINGS)) {
      expect(Class).toBe(FromContractErrors);
    }
  });

  it("is instanceof-compatible across every spelling, both ways", () => {
    expect(mismatches(SPELLINGS)).toEqual([]);
  });

  it("keeps its name, message and details", () => {
    const error = new FromErrors("basePath must be absolute", { value: "x" });
    expect(error).toBeInstanceOf(FromContractRoot);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ConfigError");
    expect(error.message).toBe("basePath must be absolute");
    expect(error.details).toEqual({ value: "x" });
    expect(new FromContractRoot("no details").details).toBeUndefined();
  });

  it("negative control: a look-alike class is caught both ways", () => {
    expect(
      mismatches({ "bun-common": FromRoot, "look-alike": LookAlike }),
    ).toEqual(["bun-common -> look-alike", "look-alike -> bun-common"]);
  });
});
