/**
 * The glob matcher against the one it replaced (#1110): that version had no
 * literal fast path. Each compiled matcher is reused across many inputs of
 * varied lengths, in both directions, so a fast path that disagrees with
 * the table matcher shows as a different answer.
 */
import { describe, expect, it } from "bun:test";
import { compileGlob, globRefusal } from "../../lib/rules/glob";
import { seededRandom } from "../helpers";

type Token =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "star" | "globstar" | "globstarSlash" | "one" };

/** The tokenizer of the matcher before #1110, verbatim. */
function tokenize(pattern: string, ignoreCase: boolean): Token[] {
  const tokens: Token[] = [];
  let text = "";
  const flush = () => {
    if (text !== "") {
      tokens.push({
        kind: "text",
        text: ignoreCase ? text.toLowerCase() : text,
      });
      text = "";
    }
  };
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*") {
      flush();
      if (pattern[i + 1] === "*" && pattern[i + 2] === "/") {
        tokens.push({ kind: "globstarSlash" });
        i += 2;
      } else if (pattern[i + 1] === "*") {
        tokens.push({ kind: "globstar" });
        i++;
      } else {
        tokens.push({ kind: "star" });
      }
    } else if (char === "?") {
      flush();
      tokens.push({ kind: "one" });
    } else {
      text += char;
    }
  }
  flush();
  return tokens;
}

/** The matcher before #1110: fresh tables on every call, no fast path. */
function previousMatcher(
  pattern: string,
  ignoreCase: boolean,
): (input: string) => boolean {
  const tokens = tokenize(pattern, ignoreCase);
  return (raw) => {
    const input = ignoreCase ? raw.toLowerCase() : raw;
    const length = input.length;
    let reach = new Uint8Array(length + 1);
    reach[0] = 1;
    for (const token of tokens) {
      const next = new Uint8Array(length + 1);
      let any = false;
      switch (token.kind) {
        case "text": {
          const text = token.text;
          for (let i = 0; i + text.length <= length; i++) {
            if (reach[i] === 1 && input.startsWith(text, i)) {
              next[i + text.length] = 1;
              any = true;
            }
          }
          break;
        }
        case "one":
          for (let i = 0; i < length; i++) {
            if (reach[i] === 1 && input.charCodeAt(i) !== 0x2f) {
              next[i + 1] = 1;
              any = true;
            }
          }
          break;
        case "globstarSlash": {
          let open = false;
          for (let i = 0; i <= length; i++) {
            if (reach[i] === 1) {
              next[i] = 1;
              any = true;
              open = true;
            }
            if (open && i < length && input.charCodeAt(i) === 0x2f) {
              next[i + 1] = 1;
              any = true;
            }
          }
          break;
        }
        case "star":
        case "globstar": {
          let open = false;
          for (let i = 0; i <= length; i++) {
            if (reach[i] === 1) open = true;
            if (open) {
              next[i] = 1;
              any = true;
            }
            if (
              token.kind === "star" &&
              i < length &&
              input.charCodeAt(i) === 0x2f
            ) {
              open = false;
            }
          }
          break;
        }
      }
      if (!any) return false;
      reach = next;
    }
    return reach[length] === 1;
  };
}

/** Pattern pieces: literals, every wildcard, and characters case folding changes in length or kind. */
const PATTERN_PARTS = [
  "/",
  "a",
  "b",
  ".",
  "env",
  "*",
  "**",
  "?",
  "/**/",
  "**/",
  "x",
  "A",
  "İ",
  "K",
  "/api",
];
/** Input pieces, from the same alphabet. */
const INPUT_PARTS = [
  "/",
  "a",
  "b",
  ".",
  "env",
  "x",
  "A",
  "/.env",
  "/a/",
  "İ",
  "K",
  "k",
  "/api",
  "/API",
];

/** The shapes the literal fast path takes, built from literal pieces. */
const SHAPES = [
  (text: string) => text,
  (text: string) => `${text}*`,
  (text: string) => `${text}**`,
  (text: string) => `*${text}`,
  (text: string) => `**${text}`,
  (text: string) => `**/${text}`,
  () => "*",
  () => "**",
  () => "**/",
  () => "?",
];
/** Literal pieces for {@link SHAPES}: no wildcard. */
const LITERALS = [
  "/",
  "a",
  "/a",
  "/api/",
  ".env",
  "/.env",
  "A/b",
  "İ",
  "K",
  "x.php",
];

/** A random string of 0 to `max` pieces of `parts`. */
function pick(
  random: () => number,
  parts: readonly string[],
  max: number,
): string {
  return Array.from(
    { length: Math.floor(random() * (max + 1)) },
    () => parts[Math.floor(random() * parts.length)],
  ).join("");
}

describe("compileGlob against the matcher it replaced", () => {
  const seed = Number(
    process.env.GLOB_DIFFERENTIAL_SEED ?? Date.now() % 1_000_000,
  );
  const random = seededRandom(seed);

  /** Compares `glob` on `inputs`, one matcher reused for all of them; returns how many were compared. */
  const compare = (
    glob: string,
    ignoreCase: boolean,
    inputs: readonly string[],
  ): number => {
    const matcher = compileGlob(glob, ignoreCase);
    const previous = previousMatcher(glob, ignoreCase);
    for (const input of inputs) {
      const got = matcher(input);
      const want = previous(input);
      if (got !== want) {
        throw new Error(
          `seed ${seed}: glob ${JSON.stringify(glob)} on ${JSON.stringify(input.length > 80 ? `${input.slice(0, 80)}…(${input.length})` : input)} (ignoreCase ${ignoreCase}): ${got}, the previous matcher says ${want}`,
        );
      }
    }
    return inputs.length;
  };

  /** Inputs for one glob: random ones, then the same lengths in reverse, then now and then a few long ones. */
  const inputsFor = (): string[] => {
    const inputs = Array.from({ length: 30 }, () =>
      pick(random, INPUT_PARTS, 8),
    );
    inputs.sort((a, b) => b.length - a.length);
    inputs.push(...[...inputs].reverse());
    if (random() < 0.1) {
      const long = pick(random, INPUT_PARTS, 8);
      inputs.push(
        `${"/a".repeat(2100)}${long}`,
        long,
        `${"x".repeat(5000)}/.env`,
        long,
      );
    }
    return inputs;
  };

  it("agrees on random globs, each matcher reused across inputs", () => {
    let compared = 0;
    for (let i = 0; i < 600; i++) {
      const glob = pick(random, PATTERN_PARTS, 6).replaceAll("***", "**");
      if (globRefusal(glob) !== undefined) continue;
      compared += compare(glob, random() < 0.5, inputsFor());
    }
    console.log(
      `glob differential seed ${seed}: ${compared} comparisons on random globs`,
    );
    expect(compared).toBeGreaterThan(20_000);
  });

  it("agrees on every shape the literal fast path takes", () => {
    let compared = 0;
    for (const shape of SHAPES) {
      for (const literal of LITERALS) {
        for (const ignoreCase of [false, true]) {
          compared += compare(shape(literal), ignoreCase, [
            ...inputsFor(),
            literal,
            `${literal}/`,
            `/${literal}`,
            `x/${literal}`,
            `${literal}x`,
            literal.toUpperCase(),
            "",
          ]);
        }
      }
    }
    console.log(
      `glob differential seed ${seed}: ${compared} comparisons on fast-path shapes`,
    );
    expect(compared).toBeGreaterThan(10_000);
  });
});
