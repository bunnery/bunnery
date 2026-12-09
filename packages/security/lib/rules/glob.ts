/**
 * Globs for request rules: `*` (any run of characters but
 * `/`), `**` (any run, `/` included; `**` before a `/` also matches
 * nothing, so the glob `/**\/.env` matches `/.env`) and `?` (one character
 * but `/`); every other
 * character is literal. Compiled to a matcher, never to a regular
 * expression, so its cost is bounded whatever the pattern: at most the
 * input's length times the number of tokens, no backtracking.
 */

/** The longest glob accepted. */
export const MAX_GLOB_LENGTH = 512;

/** One token of a glob. */
type Token =
  | {
      /** A literal run. */
      readonly kind: "text";
      /** Its characters (folded when the glob ignores case). */
      readonly text: string;
    }
  | {
      /** `*`, `**`, `**` before `/` (any run ending in `/`, or nothing) or `?`. */
      readonly kind: "star" | "globstar" | "globstarSlash" | "one";
    };

/** A compiled glob. */
export type GlobMatcher = (input: string) => boolean;

/** Why a glob was refused, or `undefined` when it is accepted. */
export function globRefusal(pattern: string): string | undefined {
  if (pattern.length === 0) return "an empty glob matches nothing";
  if (pattern.length > MAX_GLOB_LENGTH) {
    return `longer than ${MAX_GLOB_LENGTH} characters`;
  }
  if (pattern.includes("***")) return '"***" is not a glob token ("*" or "**")';
  return undefined;
}

/** The tokens of `pattern`. */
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

/** Whether `input`, from `start` to its end, holds no `/`. */
function noSlashFrom(input: string, start: number): boolean {
  return !input.includes("/", start);
}

/**
 * A matcher for the glob shapes that need no table: a literal, a literal
 * then `*` or `**`, `*`, `**` or `**` + `/` then a literal, and a lone
 * wildcard. `undefined` for every other shape.
 */
function literalMatcher(
  tokens: readonly Token[],
  ignoreCase: boolean,
): GlobMatcher | undefined {
  const fold = (raw: string) => (ignoreCase ? raw.toLowerCase() : raw);
  const [first, second] = tokens;
  if (first === undefined || tokens.length > 2) return undefined;
  if (second === undefined) {
    switch (first.kind) {
      case "text": {
        const text = first.text;
        return (raw) => fold(raw) === text;
      }
      case "star":
        return (raw) => noSlashFrom(fold(raw), 0);
      case "globstar":
        return () => true;
      case "globstarSlash":
        return (raw) => {
          const input = fold(raw);
          return input === "" || input.endsWith("/");
        };
      case "one":
        // Folded first: lower-casing can change the length ("İ" is two).
        return (raw) => {
          const input = fold(raw);
          return input.length === 1 && input !== "/";
        };
    }
  }
  if (first.kind === "text" && second.kind === "globstar") {
    const prefix = first.text;
    return (raw) => fold(raw).startsWith(prefix);
  }
  if (first.kind === "text" && second.kind === "star") {
    const prefix = first.text;
    return (raw) => {
      const input = fold(raw);
      return input.startsWith(prefix) && noSlashFrom(input, prefix.length);
    };
  }
  if (second.kind === "text" && first.kind === "globstar") {
    const suffix = second.text;
    return (raw) => fold(raw).endsWith(suffix);
  }
  if (second.kind === "text" && first.kind === "star") {
    const suffix = second.text;
    return (raw) => {
      const input = fold(raw);
      const start = input.length - suffix.length;
      // `lastIndexOf` reads a negative start as 0, so an empty run is
      // checked apart.
      return (
        input.endsWith(suffix) &&
        (start === 0 || input.lastIndexOf("/", start - 1) === -1)
      );
    };
  }
  if (second.kind === "text" && first.kind === "globstarSlash") {
    const suffix = second.text;
    return (raw) => {
      const input = fold(raw);
      const start = input.length - suffix.length;
      return (
        input.endsWith(suffix) &&
        (start === 0 || input.charCodeAt(start - 1) === 0x2f) /* / */
      );
    };
  }
  return undefined;
}

/**
 * Compiles a glob (see the module's description); throws a `TypeError` for
 * one {@link globRefusal} refuses. With `ignoreCase` both sides are folded
 * to lower case.
 *
 * A glob that is a literal, or a literal with one wildcard before or after
 * it, compiles to a string comparison. Any other runs over the input once
 * per token, keeping the set of input positions each prefix of the pattern
 * can reach (a byte per position), so it never backtracks: three
 * globstars against a long path cost the same steps as any other
 * three-wildcard glob.
 */
export function compileGlob(pattern: string, ignoreCase = false): GlobMatcher {
  const refusal = globRefusal(pattern);
  if (refusal !== undefined)
    throw new TypeError(`glob ${JSON.stringify(pattern)}: ${refusal}`);
  const tokens = tokenize(pattern, ignoreCase);
  const literal = literalMatcher(tokens, ignoreCase);
  if (literal !== undefined) return literal;
  return (raw) => {
    const input = ignoreCase ? raw.toLowerCase() : raw;
    const length = input.length;
    // reach[i]: the pattern so far can end at input position i.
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
            if (reach[i] === 1 && input.charCodeAt(i) !== 0x2f /* / */) {
              next[i + 1] = 1;
              any = true;
            }
          }
          break;
        case "globstarSlash": {
          // Nothing, or any run ending in `/`: one pass.
          let open = false;
          for (let i = 0; i <= length; i++) {
            if (reach[i] === 1) {
              next[i] = 1;
              any = true;
              open = true;
            }
            if (open && i < length && input.charCodeAt(i) === 0x2f /* / */) {
              next[i + 1] = 1;
              any = true;
            }
          }
          break;
        }
        case "star":
        case "globstar": {
          // A running "reachable" flag, reset at `/` for `*`: one pass.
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
              input.charCodeAt(i) === 0x2f /* / */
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
