/**
 * When the command may ask, and when it may colour: never in CI, under a
 * coding agent, without a terminal, or with --yes, --no-interactive or
 * --json.
 */
import { describe, expect, it } from "bun:test";
import { quietReason, styles, useColour } from "../lib/modes";

const terminal = {
  env: {},
  stdinTTY: true,
  stdoutTTY: true,
  noPrompts: false,
  json: false,
};

describe("quietReason", () => {
  it("asks at a terminal with nothing set", () => {
    expect(quietReason(terminal)).toBeUndefined();
  });

  it("never asks with --yes, --no-interactive or --json", () => {
    expect(quietReason({ ...terminal, noPrompts: true })).toBe("flag");
    expect(quietReason({ ...terminal, json: true })).toBe("json");
  });

  it("never asks without a terminal on either side", () => {
    expect(quietReason({ ...terminal, stdinTTY: false })).toBe("no-terminal");
    expect(quietReason({ ...terminal, stdoutTTY: false })).toBe("no-terminal");
  });

  it("never asks in CI", () => {
    for (const name of [
      "CI",
      "GITHUB_ACTIONS",
      "GITLAB_CI",
      "BUILDKITE",
      "CIRCLECI",
    ]) {
      expect(quietReason({ ...terminal, env: { [name]: "true" } })).toBe("ci");
    }
    // A CI variable switched off does not count.
    expect(quietReason({ ...terminal, env: { CI: "false" } })).toBeUndefined();
    expect(quietReason({ ...terminal, env: { CI: "0" } })).toBeUndefined();
  });

  it("negative control: CLAUDECODE=1 with both terminals is quiet", () => {
    expect(quietReason({ ...terminal, env: { CLAUDECODE: "1" } })).toBe(
      "agent",
    );
    for (const name of [
      "CLAUDE_CODE",
      "CURSOR_AGENT",
      "CODEX_CI",
      "GROK_AGENT",
    ]) {
      expect(quietReason({ ...terminal, env: { [name]: "1" } })).toBe("agent");
    }
  });
});

describe("useColour", () => {
  it("follows the terminal by default", () => {
    expect(useColour({}, true)).toBe(true);
    expect(useColour({}, false)).toBe(false);
  });

  it("honours NO_COLOR, FORCE_COLOR and TERM=dumb", () => {
    expect(useColour({ NO_COLOR: "1" }, true)).toBe(false);
    expect(useColour({ NO_COLOR: "" }, true)).toBe(true);
    expect(useColour({ FORCE_COLOR: "1" }, false)).toBe(true);
    expect(useColour({ FORCE_COLOR: "0" }, true)).toBe(false);
    expect(useColour({ TERM: "dumb" }, true)).toBe(false);
    expect(useColour({ NO_COLOR: "1", FORCE_COLOR: "1" }, true)).toBe(false);
  });

  it("styles plainly without colour", () => {
    expect(styles(false).red("x")).toBe("x");
    expect(styles(true).red("x")).toBe("\u001B[31mx\u001B[39m");
  });
});
