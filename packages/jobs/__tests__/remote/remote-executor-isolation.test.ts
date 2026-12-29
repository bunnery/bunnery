/**
 * `createRemoteExecutor({ isolation })`: the declaration is checked when
 * the executor is made, and every refusal names what to give instead. The
 * declaration on the wire is covered end to end by the gateway's
 * `requireIsolation` tests.
 */

import { describe, expect, it } from "bun:test";
import { ConfigError } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote/index";
import { SECRET } from "../helpers/remoteExecutor";

/** Makes an executor declaring `isolation`, given as the caller wrote it. */
function make(isolation: unknown) {
  return createRemoteExecutor({
    secret: SECRET,
    handlers: { job: () => "done" },
    ...(isolation === undefined
      ? {}
      : {
          isolation: isolation as Parameters<
            typeof createRemoteExecutor
          >[0]["isolation"],
        }),
  });
}

describe("createRemoteExecutor({ isolation })", () => {
  it("takes a whole declaration, and none", () => {
    expect(() =>
      make({ boundary: "gvisor", perJob: true, egress: "restricted" }),
    ).not.toThrow();
    expect(() => make(undefined)).not.toThrow();
  });

  const refusals: [string, unknown, string][] = [
    [
      "a declaration that is not an object",
      "container",
      "createRemoteExecutor(): isolation must be { boundary, perJob, egress }",
    ],
    [
      "an unknown key",
      { boundary: "vm", perJob: true, egress: "none", network: "none" },
      'createRemoteExecutor(): isolation has an unknown key "network": it takes boundary, perJob and egress',
    ],
    [
      "an unknown boundary",
      { boundary: "steel", perJob: true, egress: "none" },
      "createRemoteExecutor(): isolation.boundary must be one of none, container, gvisor, microvm, vm",
    ],
    [
      "a perJob that is not a boolean",
      { boundary: "vm", perJob: "yes", egress: "none" },
      "createRemoteExecutor(): isolation.perJob must be true or false",
    ],
    [
      "an unknown egress",
      { boundary: "vm", perJob: true, egress: "some" },
      "createRemoteExecutor(): isolation.egress must be one of none, restricted, open",
    ],
    [
      "a declaration missing its egress",
      { boundary: "vm", perJob: true },
      "createRemoteExecutor(): isolation.egress must be one of none, restricted, open",
    ],
  ];
  for (const [what, isolation, message] of refusals) {
    it(`refuses ${what}`, () => {
      expect(() => make(isolation)).toThrow(ConfigError);
      expect(() => make(isolation)).toThrow(message);
    });
  }
});
