/**
 * The route path and host compilers `@routejs/router` 3.0.3 used, ported to
 * TypeScript with their behaviour unchanged: the same tokens, the same
 * regular expressions (byte for byte), the same parameter keys, the same
 * path builder, and the same errors. A `BunRouter` path that path-to-regexp 8
 * rejects but that uses the older syntax (`:x?`, `:x(\d+)`, a bare `*`, `+`,
 * `(…)`) compiles here, as it did when the package was a dependency.
 *
 * Ported from `@routejs/router` 3.0.3 (https://github.com/routejs/router,
 * `src/path-regex.mjs` and `src/host-regex.mjs`), whose licence follows:
 *
 * MIT License
 *
 * Copyright (c) 2023 routejs
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/** A token of a route path or host. */
interface Token {
  /** What the token is. */
  type:
    | "ESCAPED_CHAR"
    | "MODIFIER"
    | "DELIMITER"
    | "PARAM"
    | "PARAM_REGEX"
    | "REGEX"
    | "PATH";
  /** Its text: the character, the name, the pattern or the literal. */
  value: string;
  /** A capture's key: its name, or a number for an unnamed one. */
  name?: string | number;
  /** A capture's regular expression source. */
  regex?: string;
}

/** A token that captures: the tokenizer gives each its `name` and `regex`. */
type CaptureToken = Token & {
  /** The capture's key. */
  name: string | number;
  /** The capture's regular expression source. */
  regex: string;
};

/** Whether `token` is a `*` modifier (an unnamed capture of anything), which the tokenizer gives a `name` and `regex`. */
function isWildcardMark(token: Token | undefined): token is CaptureToken {
  return (
    token !== undefined &&
    token.type === "MODIFIER" &&
    token.value === "*" &&
    token.name !== undefined &&
    token.regex !== undefined
  );
}

/** A compiled capture: its key, its source, and whether it may be absent. */
export interface RoutejsParam {
  /** The key the capture is published under: a name, or a number. */
  name: string | number;
  /** Its regular expression source, as placed in the whole one. */
  regex: string;
  /** Whether a `?` follows it. */
  optional: boolean;
}

/** What {@link routejsPathRegex} and {@link routejsHostRegex} return. */
export interface RoutejsCompiled {
  /** The regular expression, with `i` unless case-sensitive. */
  regex: RegExp;
  /** The captures, in order. */
  params: RoutejsParam[];
  /**
   * Builds a path (or host) from params by key, as routejs's `route()` does:
   * values are inserted as given, and a missing required one throws.
   */
  compile: (params?: object) => string;
}

/** Characters escaped in literal text. */
const LITERAL_SPECIALS = /([.+*?=^!:${}()[\]|/\\])/g;

/** Whether `code` may appear in a param name: `0-9`, `A-Z`, `a-z`, `_`. */
function isNameCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

/** routejs's tokenizer, for a path (`delimiter` `/`) or a host (`.`). */
function tokenize(str: string, delimiter: "/" | "."): Token[] {
  const paramRegex = delimiter === "/" ? "([^\\/]+?)" : "([^\\.]+?)";
  const tokens: Token[] = [];
  let i = 0;
  let key = 0;
  while (i < str.length) {
    const char = str[i];

    if (char === "\\") {
      tokens.push({ type: "ESCAPED_CHAR", value: str[i + 1] ?? "\\" });
      i = i + 2;
      continue;
    }

    if (char === "*" || char === "+" || char === "?") {
      if (char === "*") {
        tokens.push({
          type: "MODIFIER",
          value: str[i++],
          name: key++,
          regex: "(.*)",
        });
      } else {
        tokens.push({ type: "MODIFIER", value: str[i++] });
      }
      continue;
    }

    if (char === delimiter) {
      tokens.push({ type: "DELIMITER", value: str[i++] });
      continue;
    }

    if (char === ":") {
      let name = "";
      let j = i + 1;
      while (j < str.length && isNameCode(str.charCodeAt(j))) {
        name += str[j++];
      }
      if (!name) throw new TypeError(`Missing parameter name at ${i}`);
      tokens.push({ type: "PARAM", value: name, name, regex: paramRegex });
      i = j;
      continue;
    }

    if (char === "(") {
      let count = 1;
      let pattern = "";
      let j = i + 1;

      if (str[j] === "?") {
        throw new TypeError(`Pattern cannot start with "?" at ${j}`);
      }

      while (j < str.length) {
        if (str[j] === "\\") {
          pattern += str[j++] + str[j++];
          continue;
        }
        if (str[j] === ")") {
          count--;
          if (count === 0) {
            j++;
            break;
          }
        } else if (str[j] === "(") {
          count++;
          if (str[j + 1] !== "?") {
            throw new TypeError(`Capturing groups are not allowed at ${j}`);
          }
        }
        pattern += str[j++];
      }

      if (count) throw new TypeError(`Unbalanced pattern at ${i}`);
      if (!pattern) throw new TypeError(`Missing pattern at ${i}`);

      const last = tokens.at(-1);
      if (last !== undefined && last.type === "PARAM") {
        tokens[tokens.length - 1] = {
          type: "PARAM_REGEX",
          value: pattern,
          name: last.name,
          regex: `(${pattern})`,
        };
      } else {
        tokens.push({
          type: "REGEX",
          value: pattern,
          name: key++,
          regex: `(${pattern})`,
        });
      }
      i = j;
      continue;
    }

    let text = "";
    let j = i;
    while (j < str.length) {
      const c = str[j];
      if (
        c === "\\" ||
        c === "*" ||
        c === "+" ||
        c === "?" ||
        c === ":" ||
        c === "(" ||
        c === delimiter
      ) {
        break;
      }
      text += str[j++];
    }
    tokens.push({ type: "PATH", value: text });
    i = j;
  }
  return tokens;
}

/** Whether `token` is a capture that a `?` may follow. */
function isCapture(token: Token | undefined): token is CaptureToken {
  return (
    token !== undefined &&
    (token.type === "PARAM" ||
      token.type === "PARAM_REGEX" ||
      token.type === "REGEX")
  );
}

/** Whether `token` is a `?` modifier. */
function isOptionalMark(token: Token | undefined): boolean {
  return (
    token !== undefined && token.type === "MODIFIER" && token.value === "?"
  );
}

/** routejs's builder over `tokens` (the same for paths and hosts). */
function builder(tokens: Token[]): (params?: object) => string {
  return (params = {}) => {
    let compiled = "";
    let i = 0;
    while (i < tokens.length) {
      const token = tokens[i];
      if (token.type === "DELIMITER" || token.type === "PATH") {
        compiled += token.value;
        i++;
        continue;
      }
      if (isCapture(token) || isWildcardMark(token)) {
        const name = token.name;
        if (Object.hasOwn(params, name)) {
          // `+`, not `String()`: an object converts through `valueOf` first,
          // as routejs's concatenation did.
          compiled += Reflect.get(params, name);
          i++;
          continue;
        }
        if (isOptionalMark(tokens[i + 1])) {
          if (tokens[i + 2]?.type === "DELIMITER") {
            i = i + 3;
            continue;
          }
        } else {
          throw new TypeError(
            "invalid route parameters, please provide all route parameters",
          );
        }
      }
      i++;
    }
    return compiled;
  };
}

/**
 * Compiles a route path as routejs did: `^…\/?$`, an optional `/:x?` segment
 * taking its `/` with it, a bare `*` capturing `(.*)` under a numbered key.
 *
 * @throws TypeError on a malformed path (a param with no name, an
 *   unbalanced or empty group, a capturing group inside one).
 */
export function routejsPathRegex(
  str: string,
  caseSensitive = false,
): RoutejsCompiled {
  const tokens = tokenize(str, "/");
  const params: RoutejsParam[] = [];
  let source = "";
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token.type === "DELIMITER") {
      if (
        isCapture(tokens[index + 1]) &&
        isOptionalMark(tokens[index + 2]) &&
        (tokens[index + 3] === undefined ||
          tokens[index + 3].type === "DELIMITER")
      ) {
        index++;
        continue;
      }
      source += token.value;
      index++;
      continue;
    }

    if (isCapture(token)) {
      const param: RoutejsParam = {
        name: token.name,
        regex: token.regex,
        optional: isOptionalMark(tokens[index + 1]),
      };
      if (
        param.optional &&
        tokens[index - 1]?.type === "DELIMITER" &&
        (tokens[index + 2] === undefined ||
          tokens[index + 2].type === "DELIMITER")
      ) {
        param.regex = `(?:\\/${param.regex})?`;
        index = index + 2;
      } else {
        index++;
      }
      params.push(param);
      source += param.regex;
      continue;
    }

    if (isWildcardMark(token)) {
      params.push({
        name: token.name,
        regex: token.regex,
        optional: false,
      });
      source += token.regex;
      index++;
      continue;
    }

    if (token.type === "ESCAPED_CHAR") {
      source += `\\${token.value}`;
      index++;
      continue;
    }

    if (token.type === "PATH") {
      source += token.value.replace(LITERAL_SPECIALS, "\\$1");
      index++;
      continue;
    }
    source += token.value;
    index++;
  }

  source = source.replace(/\/$/gm, "");
  source = source === "" ? "^/?$" : `^${source}/?$`;
  return {
    regex: caseSensitive ? new RegExp(source) : new RegExp(source, "i"),
    params,
    compile: builder(tokens),
  };
}

/**
 * Compiles a host pattern as routejs did: `.` delimits the labels, an
 * optional label takes its `.` with it, and a port may follow (`(?::\d+)?`).
 * An empty host compiles to a regex that matches everything.
 *
 * @throws TypeError on a malformed host, as {@link routejsPathRegex} does,
 *   and (as routejs did) on a leading optional label with nothing after it.
 */
export function routejsHostRegex(
  str: string,
  caseSensitive = false,
): RoutejsCompiled {
  const tokens = tokenize(str, ".");
  const params: RoutejsParam[] = [];
  let source = "";
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token.type === "DELIMITER") {
      if (
        isCapture(tokens[index + 1]) &&
        isOptionalMark(tokens[index + 2]) &&
        (tokens[index + 3] === undefined ||
          tokens[index + 3].type === "DELIMITER")
      ) {
        index++;
        continue;
      }
      source += token.value;
      index++;
      continue;
    }

    if (isCapture(token)) {
      const param: RoutejsParam = {
        name: token.name,
        regex: token.regex,
        optional: isOptionalMark(tokens[index + 1]),
      };
      if (param.optional) {
        if (
          tokens[index - 1]?.type === "DELIMITER" &&
          (tokens[index + 2] === undefined ||
            tokens[index + 2].type === "DELIMITER")
        ) {
          param.regex = `(?:\\.${param.regex})?`;
          index = index + 2;
        } else if (index === 0) {
          // routejs read `tokens[index + 2].type` here without a guard, so a
          // leading optional label with nothing after it threw a TypeError.
          const after = tokens[index + 2];
          if (after === undefined) {
            throw new TypeError(
              "Cannot read properties of undefined (reading 'type')",
            );
          }
          if (after.type === "DELIMITER") {
            param.regex = `(?:${param.regex}\\.)?`;
            index = index + 3;
          } else {
            index++;
          }
        } else {
          index++;
        }
      } else {
        index++;
      }
      params.push(param);
      source += param.regex;
      continue;
    }

    if (isWildcardMark(token)) {
      params.push({
        name: token.name,
        regex: token.regex,
        optional: false,
      });
      source += token.regex;
      index++;
      continue;
    }

    if (token.type === "ESCAPED_CHAR") {
      source += `\\${token.value}`;
      index++;
      continue;
    }

    if (token.type === "PATH") {
      source += token.value.replace(LITERAL_SPECIALS, "\\$1");
      index++;
      continue;
    }
    source += token.value;
    index++;
  }

  source = source.replace(/\/$/gm, "");
  if (source !== "") {
    source = `^${source}(?:\\:\\d+)?$`;
  }
  return {
    regex: caseSensitive ? new RegExp(source) : new RegExp(source, "i"),
    params,
    compile: builder(tokens),
  };
}
