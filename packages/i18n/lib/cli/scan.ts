/**
 * Finding an app's catalogues: the files its entries reach, and every
 * `defineMessages("<namespace>", { … })` in them with each message's JSDoc as
 * its note. Bun only: it reads files and uses Bun's transpiler, so it needs
 * no TypeScript of its own. Nothing runs at load.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { readErrorMessage } from "../core/read";

/** One message of a catalogue, as the command line reads it from source. */
export interface ScannedMessage {
  /** Its full key, `<namespace>.<key>`. */
  readonly key: string;
  /** Its English. */
  readonly english: string;
  /** Its note: the JSDoc above it, on one line, or `""`. */
  readonly note: string;
  /** The file that declares it, relative to the directory the scan was asked from. */
  readonly file: string;
}

/** The loaders the scan reads source with. */
const LOADERS = ["js", "jsx", "ts", "tsx"] as const;

/** Transpilers by loader: they turn TypeScript and JSX into JavaScript, which has no type or JSX syntax left to mislead the reader below. */
const transpilers = new Map<string, Bun.Transpiler>();

/** The transpiler for `file`, by its extension (a `.ts` file is not read as JSX, where `<T>(x) => x` means something else). */
function transpilerOf(file: string): Bun.Transpiler {
  const extension = /\.[cm]?([jt]sx?)$/.exec(file)?.[1] ?? "tsx";
  const loader = LOADERS.find((each) => each === extension) ?? "tsx";
  let made = transpilers.get(loader);
  if (made === undefined) {
    made = new Bun.Transpiler({ loader });
    transpilers.set(loader, made);
  }
  return made;
}

/** The message of Bun's refusal of `file`: the file, the line and the column when known, and what is wrong. */
function unreadableMessage(
  file: string,
  where: string | undefined,
  message: string,
): string {
  return `${where === undefined ? file : `${file}:${where}`}: ${message}`;
}

/** The `line:column` of what Bun's transpiler throws (a `BuildMessage`'s `position`), when it has one. */
function readPosition(error: unknown): string | undefined {
  if (
    typeof error !== "object" ||
    error === null ||
    !("position" in error) ||
    typeof error.position !== "object" ||
    error.position === null ||
    !("line" in error.position) ||
    !("column" in error.position)
  ) {
    return undefined;
  }
  const { line, column } = error.position;
  return typeof line === "number" && typeof column === "number"
    ? `${line}:${column}`
    : undefined;
}

/** A string read from JavaScript source, and where it ended. */
interface Read {
  /** The string's value. */
  readonly value: string;
  /** The index just past its closing quote. */
  readonly end: number;
}

/** What one-letter escapes stand for. */
const ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  v: "\v",
  0: "\0",
};

/** The value of a string or substitution-free template literal starting at `at` (its quote), or `undefined`. */
function readString(text: string, at: number): Read | undefined {
  const quote = text[at];
  if (quote !== '"' && quote !== "'" && quote !== "`") return undefined;
  let value = "";
  let i = at + 1;
  while (i < text.length) {
    const char = text[i]!;
    if (char === quote) return { value, end: i + 1 };
    if (quote === "`" && char === "$" && text[i + 1] === "{") return undefined;
    if (char !== "\\") {
      value += char;
      i++;
      continue;
    }
    const next = text[i + 1]!;
    i += 2;
    if (next in ESCAPES) {
      value += ESCAPES[next];
    } else if (next === "x") {
      value += String.fromCharCode(Number.parseInt(text.slice(i, i + 2), 16));
      i += 2;
    } else if (next === "u" && text[i] === "{") {
      const close = text.indexOf("}", i);
      value += String.fromCodePoint(
        Number.parseInt(text.slice(i + 1, close), 16),
      );
      i = close + 1;
    } else if (next === "u") {
      value += String.fromCharCode(Number.parseInt(text.slice(i, i + 4), 16));
      i += 4;
    } else if (next === "\r") {
      if (text[i] === "\n") i++;
    } else if (next !== "\n" && next !== "\u2028" && next !== "\u2029") {
      value += next;
    }
  }
  return undefined;
}

/** The index of the first character at or after `at` that is not white space. */
function skipSpace(text: string, at: number): number {
  let i = at;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  return i;
}

/** Characters after which a `/` starts a regular expression rather than dividing. */
const BEFORE_REGEX = new Set("(,=:[!&|?{};+-*%<>~^".split(""));

/** Words after which a `/` starts a regular expression. */
const KEYWORDS_BEFORE_REGEX = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "yield",
  "await",
]);

/** The index past a quoted string that starts at `at`. */
function skipQuoted(js: string, at: number, quote: string): number {
  let i = at + 1;
  while (i < js.length && js[i] !== quote) i += js[i] === "\\" ? 2 : 1;
  return i + 1;
}

/**
 * The index past a template's text from `at`: past its closing backtick, or
 * past the `${` that opens a substitution, recording the brace depth that
 * closes it.
 */
function skipTemplate(
  js: string,
  at: number,
  templates: number[],
  depth: number,
): number {
  let i = at;
  while (i < js.length) {
    if (js[i] === "\\") {
      i += 2;
      continue;
    }
    if (js[i] === "`") return i + 1;
    if (js[i] === "$" && js[i + 1] === "{") {
      templates.push(depth);
      return i + 2;
    }
    i++;
  }
  return i;
}

/** The index past a regular expression literal that starts at `at`. */
function skipRegex(js: string, at: number): number {
  let i = at + 1;
  let inClass = false;
  while (i < js.length) {
    const char = js[i]!;
    if (char === "\\") {
      i += 2;
      continue;
    }
    if (char === "\n") return i;
    if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) break;
    i++;
  }
  i++;
  while (i < js.length && /[a-z]/i.test(js[i]!)) i++;
  return i;
}

/**
 * Whether the parentheses opening at `open` are a method's parameters: a
 * `{` follows them on the same line, which a call never has.
 */
function isMethod(js: string, open: number): boolean {
  let depth = 0;
  let i = open;
  while (i < js.length) {
    const char = js[i]!;
    if (char === '"' || char === "'") {
      i = skipQuoted(js, i, char);
      continue;
    }
    if (char === "`") {
      i = skipTemplate(js, i + 1, [], 0);
      continue;
    }
    if (char === "(") depth++;
    if (char === ")" && --depth === 0) break;
    i++;
  }
  const after = /^[ \t]*\{/.exec(js.slice(i + 1, i + 64));
  return after !== null;
}

/**
 * The start of every `defineMessages(` call in JavaScript source, outside
 * strings, templates, comments and regular expressions.
 */
function callsIn(js: string): number[] {
  const calls: number[] = [];
  let i = 0;
  let last = "";
  let word = "";
  /** The word before the current one, to tell `function defineMessages(` from a call. */
  let previous = "";
  const templates: number[] = [];
  let depth = 0;
  while (i < js.length) {
    const char = js[i]!;
    if (char === "/" && js[i + 1] === "/") {
      const end = js.indexOf("\n", i);
      i = end === -1 ? js.length : end;
      continue;
    }
    if (char === "/" && js[i + 1] === "*") {
      const end = js.indexOf("*/", i + 2);
      i = end === -1 ? js.length : end + 2;
      continue;
    }
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    if (char === '"' || char === "'") {
      i = skipQuoted(js, i, char);
      last = '"';
      word = "";
      continue;
    }
    if (char === "`" || (char === "}" && templates.at(-1) === depth)) {
      if (char === "}") templates.pop();
      i = skipTemplate(js, i + 1, templates, depth);
      last = "`";
      word = "";
      continue;
    }
    if (
      char === "/" &&
      (last === "" || BEFORE_REGEX.has(last) || KEYWORDS_BEFORE_REGEX.has(word))
    ) {
      i = skipRegex(js, i);
      last = "/";
      word = "";
      continue;
    }
    if (/[\w$]/.test(char)) {
      let end = i;
      while (end < js.length && /[\w$]/.test(js[end]!)) end++;
      word = js.slice(i, end);
      if (
        word === "defineMessages" &&
        js[i - 1] !== "." &&
        previous !== "function" &&
        js[skipSpace(js, end)] === "(" &&
        !isMethod(js, skipSpace(js, end))
      ) {
        calls.push(i);
      }
      previous = word;
      last = "a";
      i = end;
      continue;
    }
    if (char === "{") depth++;
    if (char === "}") depth--;
    last = char;
    word = "";
    i++;
  }
  return calls;
}

/** A catalogue read from a call: its namespace and its messages in order. */
interface Call {
  /** The namespace. */
  readonly namespace: string;
  /** Its messages, key and English, in the order written. */
  readonly messages: readonly (readonly [string, string])[];
}

/** The catalogue a `defineMessages(` call at `at` declares. @throws An `Error` naming `file` for a call it cannot read. */
function readCall(js: string, at: number, file: string): Call {
  const shape = `${file}: defineMessages() needs a namespace string and an object of messages`;
  let i = skipSpace(js, js.indexOf("(", at) + 1);
  const namespace = js[i] === "`" ? undefined : readString(js, i);
  if (namespace === undefined) throw new Error(shape);
  const name = JSON.stringify(namespace.value);
  i = skipSpace(js, namespace.end);
  if (js[i] !== ",") throw new Error(shape);
  i = skipSpace(js, i + 1);
  if (js[i] !== "{") {
    throw new Error(
      `${file}: defineMessages(${name}) takes an object literal of messages`,
    );
  }
  i = skipSpace(js, i + 1);
  const messages: (readonly [string, string])[] = [];
  const notMessage = (): Error =>
    new Error(
      `${file}: every message of defineMessages(${name}) is a key and a string literal`,
    );
  while (js[i] !== "}") {
    let key: string;
    const quoted = js[i] === "`" ? undefined : readString(js, i);
    if (quoted === undefined) {
      const match = /^[A-Z_$][\w$]*/i.exec(js.slice(i, i + 256));
      if (match === null) throw notMessage();
      key = match[0];
      i += key.length;
    } else {
      key = quoted.value;
      i = quoted.end;
    }
    i = skipSpace(js, i);
    if (js[i] !== ":") throw notMessage();
    i = skipSpace(js, i + 1);
    const value = readString(js, i);
    if (value === undefined) throw notMessage();
    messages.push([key, value.value]);
    i = skipSpace(js, value.end);
    if (js[i] === ",") i = skipSpace(js, i + 1);
    else if (js[i] !== "}") throw notMessage();
  }
  return { namespace: namespace.value, messages };
}

/** A JSDoc block's text on one line: its `*` margins and blank lines gone. */
function noteText(doc: string): string {
  return doc
    .replace(/^\/\*\*|\*\/$/g, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .filter(Boolean)
    .join(" ");
}

/** `text` as a regular expression that matches it literally. */
function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The index past the white space and comments at `at` in `source`, and the
 * last JSDoc block among those comments that starts on a later line than
 * `at` (`undefined` when there is none): a comment on the line of the
 * comma before a message belongs to the message before it.
 */
function skipTrivia(
  source: string,
  at: number,
): { end: number; doc: string | undefined } {
  let i = at;
  let doc: string | undefined;
  let newLine = false;
  for (;;) {
    while (i < source.length && /\s/.test(source[i]!)) {
      if (source[i] === "\n") newLine = true;
      i++;
    }
    if (source.startsWith("//", i)) {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
    } else if (source.startsWith("/*", i)) {
      const close = source.indexOf("*/", i + 2);
      const end = close === -1 ? source.length : close + 2;
      if (newLine && source.startsWith("/**", i)) doc = source.slice(i, end);
      i = end;
    } else {
      return { end: i, doc };
    }
  }
}

/**
 * Reads the object of messages whose `{` is at `at` in the original source:
 * each key, its English and its note (the last JSDoc block before the key,
 * after the comma before it). `undefined` when the text there is not such
 * an object.
 */
function sourceObject(
  source: string,
  at: number,
): { messages: [string, string][]; notes: string[] } | undefined {
  const messages: [string, string][] = [];
  const notes: string[] = [];
  let { end: i, doc } = skipTrivia(source, at + 1);
  while (source[i] !== "}") {
    let key: string;
    const quoted = source[i] === "`" ? undefined : readString(source, i);
    if (quoted === undefined) {
      const match = /^[A-Z_$][\w$]*/i.exec(source.slice(i, i + 256));
      if (match === null) return undefined;
      key = match[0];
      i += key.length;
    } else {
      key = quoted.value;
      i = quoted.end;
    }
    i = skipTrivia(source, i).end;
    if (source[i] !== ":") return undefined;
    i = skipTrivia(source, i + 1).end;
    const value = readString(source, i);
    if (value === undefined) return undefined;
    messages.push([key, value.value]);
    notes.push(doc === undefined ? "" : noteText(doc));
    i = skipTrivia(source, value.end).end;
    if (source[i] === ",") ({ end: i, doc } = skipTrivia(source, i + 1));
    else if (source[i] === "}") break;
    else return undefined;
  }
  return { messages, notes };
}

/**
 * The note of each message of `call`, read from the original `source` from
 * `from` on: the first `defineMessages("<namespace>", {` there whose object
 * holds the same messages. Returns the notes and where the reading stopped,
 * or `undefined` when the source does not write them as plain literals (a
 * value in parentheses, `as const`, a sum of strings).
 */
function notesOf(
  source: string,
  from: number,
  call: Call,
): { notes: string[]; end: number } | undefined {
  const opening = new RegExp(
    String.raw`\bdefineMessages\s*(?:<[^()]*>\s*)?\(\s*(["'])${escaped(call.namespace)}\1`,
    "g",
  );
  opening.lastIndex = from;
  const wanted = JSON.stringify(call.messages);
  for (
    let found = opening.exec(source);
    found !== null;
    found = opening.exec(source)
  ) {
    let i = skipTrivia(source, found.index + found[0].length).end;
    if (source[i] !== ",") continue;
    i = skipTrivia(source, i + 1).end;
    if (source[i] !== "{") continue;
    const read = sourceObject(source, i);
    if (read !== undefined && JSON.stringify(read.messages) === wanted) {
      return { notes: read.notes, end: i };
    }
  }
  return undefined;
}

/**
 * Every message of every `defineMessages("<namespace>", { … })` call in one
 * TypeScript or JavaScript file, with its note.
 *
 * @throws An `Error` naming `file` for source Bun cannot parse, and for a
 *   call whose namespace is not a string literal, whose messages are not an object literal, or whose messages are
 *   not each a key and a string literal.
 */
export function cataloguesIn(file: string, text: string): ScannedMessage[] {
  if (!text.includes("defineMessages")) return [];
  let js: string;
  try {
    js = transpilerOf(file).transformSync(text);
  } catch (error) {
    throw new Error(
      unreadableMessage(file, readPosition(error), readErrorMessage(error)),
      { cause: error },
    );
  }
  const out: ScannedMessage[] = [];
  let from = 0;
  for (const at of callsIn(js)) {
    const call = readCall(js, at, file);
    const read = notesOf(text, from, call);
    if (read === undefined) {
      throw new Error(
        `${file}: every message of defineMessages(${JSON.stringify(call.namespace)}) is a key and a string literal`,
      );
    }
    const { notes, end } = read;
    from = end;
    call.messages.forEach(([key, english], index) => {
      out.push({
        key: `${call.namespace}.${key}`,
        english,
        note: notes[index]!,
        file,
      });
    });
  }
  return out;
}

/** A `package.json`, as far as resolving its own name needs. */
interface Manifest {
  /** Its directory. */
  readonly dir: string;
  /** Its name. */
  readonly name: string | undefined;
  /** Its `exports`, when it is an object of subpaths. */
  readonly exports: object | undefined;
}

/** The nearest `package.json` at or above `dir`, or `undefined`. */
function manifestOf(dir: string): Manifest | undefined {
  for (let at = dir; ; at = dirname(at)) {
    const file = join(at, "package.json");
    if (existsSync(file)) {
      return readManifest(JSON.parse(readFileSync(file, "utf8")), at);
    }
    if (dirname(at) === at) return undefined;
  }
}

/** A parsed `package.json`'s `name` and `exports` (an object of subpaths). */
function readManifest(read: unknown, dir: string): Manifest {
  if (typeof read !== "object" || read === null) {
    return { dir, name: undefined, exports: undefined };
  }
  return {
    dir,
    name:
      "name" in read && typeof read.name === "string" ? read.name : undefined,
    exports:
      "exports" in read &&
      typeof read.exports === "object" &&
      read.exports !== null
        ? read.exports
        : undefined,
  };
}

/** The file an `exports` target names: a string, or a conditions object's `default`. */
function readTarget(target: unknown): string | undefined {
  if (typeof target === "string") return target;
  return typeof target === "object" &&
    target !== null &&
    "default" in target &&
    typeof target.default === "string"
    ? target.default
    : undefined;
}

/** The source file a package's own `exports` maps `specifier` to, or `undefined`. */
function selfReference(from: string, specifier: string): string | undefined {
  const manifest = manifestOf(dirname(from));
  if (
    manifest?.name === undefined ||
    !specifier.startsWith(`${manifest.name}/`)
  ) {
    return undefined;
  }
  const path =
    manifest.exports === undefined
      ? undefined
      : readTarget(
          Reflect.get(
            manifest.exports,
            `.${specifier.slice(manifest.name.length)}`,
          ),
        );
  return path === undefined ? undefined : join(manifest.dir, path);
}

/** The file a relative or self-referencing import from `from` names, or `undefined` for another package's. */
function resolveImport(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith(".")
    ? resolve(dirname(from), specifier)
    : selfReference(from, specifier);
  if (base === undefined) return undefined;
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ]) {
    if (/\.[cm]?[jt]sx?$/.test(candidate) && existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Every source file `entries` reach through static and dynamic imports,
 * sorted: relative ones, and the package's own name through its `exports`.
 * Other packages are not followed, nor type-only imports, since a catalogue
 * is a value.
 *
 * @throws An `Error` naming a file Bun cannot read as TypeScript.
 */
export function reachable(entries: readonly string[]): string[] {
  const seen = new Set<string>();
  const queue = entries.map((entry) => resolve(entry));
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    let imports: readonly { path: string }[];
    try {
      imports = transpilerOf(file).scanImports(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(
        unreadableMessage(file, readPosition(error), readErrorMessage(error)),
        { cause: error },
      );
    }
    for (const { path } of imports) {
      const target = resolveImport(file, path);
      if (target !== undefined && !seen.has(target)) queue.push(target);
    }
  }
  return [...seen].toSorted();
}

/**
 * Every message of the catalogues `entries` reach, by full key, sorted, with
 * files named relative to `root`. `skip` leaves a file out.
 *
 * @throws An `Error` when one key is declared in two files, or a catalogue
 *   cannot be read.
 */
export function scanMessages(
  entries: readonly string[],
  root: string = process.cwd(),
  skip: (file: string) => boolean = () => false,
): Map<string, ScannedMessage> {
  const messages = new Map<string, ScannedMessage>();
  for (const file of reachable(entries)) {
    if (skip(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const message of cataloguesIn(relative(root, file), text)) {
      const known = messages.get(message.key);
      if (known !== undefined && known.file !== message.file) {
        throw new Error(
          `${message.key} is declared in ${known.file} and in ${message.file}: one namespace per catalogue`,
        );
      }
      messages.set(message.key, message);
    }
  }
  return new Map([...messages].toSorted(([a], [b]) => (a < b ? -1 : 1)));
}
