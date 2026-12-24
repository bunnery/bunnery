/**
 * The part of Structured Field Values (RFC 8941) that HTTP message
 * signatures need: dictionaries whose members are inner lists or items, with
 * parameters, and the bare items integer, string, token, byte sequence and
 * boolean. Decimals are not read: no field here holds one.
 *
 * The reader follows RFC 8941 §4.2's parsing algorithms character by
 * character, and answers `undefined` for anything they fail. It is stricter
 * in one place: a key given twice, in a dictionary or in one set of
 * parameters, fails, where RFC 8941 keeps the last. Two members under one
 * label are what a man in the middle appends, and a verifier and a proxy that
 * each keep another one disagree about what was signed.
 */
import { fromBase64, toBase64 } from "./bytes";

/** A token: a bare item written without quotes (`application/json`, `*`). */
export class Token {
  /** The token's characters. */
  readonly token: string;

  constructor(token: string) {
    this.token = token;
  }
}

/** A bare item: integer, string, token, byte sequence or boolean. */
export type BareItem = number | string | Token | Uint8Array | boolean;

/** Parameters, in the order they were written. */
export type Parameters = Map<string, BareItem>;

/** An item with its parameters. */
export interface Item {
  /** The bare item. */
  readonly value: BareItem;
  /** Its parameters. */
  readonly params: Parameters;
}

/** An inner list with its parameters. */
export interface InnerList {
  /** The list's items, in order. */
  readonly items: Item[];
  /** The list's own parameters. */
  readonly params: Parameters;
}

/** A dictionary member. */
export type Member = Item | InnerList;

/** Whether `member` is an inner list. */
export function isInnerList(member: Member): member is InnerList {
  return "items" in member;
}

const SP = 0x20;
const HTAB = 0x09;

/** Whether `code` is a lower-case letter. */
function isLcAlpha(code: number): boolean {
  return code >= 0x61 && code <= 0x7a;
}

/** Whether `code` is a letter. */
function isAlpha(code: number): boolean {
  return isLcAlpha(code) || (code >= 0x41 && code <= 0x5a);
}

/** Whether `code` is a digit. */
function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

/** RFC 9110's `tchar`s, by character code: a table built once, read per character. */
const TCHAR = (() => {
  const table = new Uint8Array(128);
  for (const char of "!#$%&'*+-.^_`|~0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")
    table[char.charCodeAt(0)] = 1;
  return table;
})();

/** Whether `code` is an RFC 9110 `tchar`. */
function isTchar(code: number): boolean {
  return code >= 0 && code < 128 && TCHAR[code] === 1;
}

/** Whether `code` may appear in a byte sequence's base64. */
function isBase64(code: number): boolean {
  return (
    isAlpha(code) ||
    isDigit(code) ||
    code === 0x2b ||
    code === 0x2f ||
    code === 0x3d
  );
}

/** A reader over one field value. */
class Reader {
  /** The field value. */
  readonly text: string;
  /** Where the next character is. */
  at = 0;

  constructor(text: string) {
    this.text = text;
  }

  /** The next character's code, or -1 at the end. */
  peek(): number {
    return this.at < this.text.length ? this.text.charCodeAt(this.at) : -1;
  }

  /** Skips spaces. */
  skipSp(): void {
    while (this.peek() === SP) this.at++;
  }

  /** Skips optional whitespace: spaces and tabs. */
  skipOws(): void {
    for (let c = this.peek(); c === SP || c === HTAB; c = this.peek())
      this.at++;
  }

  /** A key (RFC 8941 §4.2.3.3), or `undefined`. */
  key(): string | undefined {
    const start = this.at;
    const first = this.peek();
    if (!isLcAlpha(first) && first !== 0x2a) return undefined;
    this.at++;
    for (let c = this.peek(); ; c = this.peek()) {
      if (
        isLcAlpha(c) ||
        isDigit(c) ||
        c === 0x5f ||
        c === 0x2d ||
        c === 0x2e ||
        c === 0x2a
      )
        this.at++;
      else break;
    }
    return this.text.slice(start, this.at);
  }

  /** A bare item (RFC 8941 §4.2.3.1), or `undefined`. */
  bareItem(): BareItem | undefined {
    const c = this.peek();
    if (c === 0x2d || isDigit(c)) return this.integer();
    if (c === 0x22) return this.string();
    if (c === 0x3a) return this.bytes();
    if (c === 0x3f) return this.boolean();
    if (isAlpha(c) || c === 0x2a) return this.token();
    return undefined;
  }

  /** An integer of at most 15 digits; a decimal fails. */
  integer(): number | undefined {
    let sign = 1;
    if (this.peek() === 0x2d) {
      sign = -1;
      this.at++;
    }
    const start = this.at;
    while (isDigit(this.peek())) this.at++;
    const digits = this.at - start;
    if (digits === 0 || digits > 15 || this.peek() === 0x2e) return undefined;
    return sign * Number(this.text.slice(start, this.at));
  }

  /** A string: printable ASCII, with `\"` and `\\` the only escapes. */
  string(): string | undefined {
    this.at++;
    let out = "";
    // The characters since the last escape, copied in one slice.
    let from = this.at;
    for (;;) {
      const c = this.peek();
      if (c === -1) return undefined;
      if (c === 0x22) {
        out += this.text.slice(from, this.at);
        this.at++;
        return out;
      }
      if (c === 0x5c) {
        out += this.text.slice(from, this.at);
        const next = this.text.charCodeAt(this.at + 1);
        if (next !== 0x22 && next !== 0x5c) return undefined;
        this.at += 2;
        from = this.at - 1;
      } else if (c < 0x20 || c > 0x7e) return undefined;
      else this.at++;
    }
  }

  /** A token. */
  token(): Token {
    const start = this.at;
    this.at++;
    for (let c = this.peek(); ; c = this.peek()) {
      if (isTchar(c) || c === 0x3a || c === 0x2f) this.at++;
      else break;
    }
    return new Token(this.text.slice(start, this.at));
  }

  /** A byte sequence, `:base64:`. */
  bytes(): Uint8Array | undefined {
    this.at++;
    const start = this.at;
    while (isBase64(this.peek())) this.at++;
    if (this.peek() !== 0x3a) return undefined;
    const encoded = this.text.slice(start, this.at);
    this.at++;
    return fromBase64(encoded);
  }

  /** A boolean, `?0` or `?1`. */
  boolean(): boolean | undefined {
    this.at++;
    const c = this.peek();
    if (c !== 0x30 && c !== 0x31) return undefined;
    this.at++;
    return c === 0x31;
  }

  /** Parameters (RFC 8941 §4.2.3.2); a key given twice fails. */
  parameters(): Parameters | undefined {
    const params: Parameters = new Map();
    while (this.peek() === 0x3b) {
      this.at++;
      this.skipSp();
      const key = this.key();
      if (key === undefined || params.has(key)) return undefined;
      let value: BareItem | undefined = true;
      if (this.peek() === 0x3d) {
        this.at++;
        value = this.bareItem();
        if (value === undefined) return undefined;
      }
      params.set(key, value);
    }
    return params;
  }

  /** An item with its parameters. */
  item(): Item | undefined {
    const value = this.bareItem();
    if (value === undefined) return undefined;
    const params = this.parameters();
    return params === undefined ? undefined : { value, params };
  }

  /** An inner list (RFC 8941 §4.2.1.2). */
  innerList(): InnerList | undefined {
    this.at++;
    const items: Item[] = [];
    for (;;) {
      this.skipSp();
      const c = this.peek();
      if (c === 0x29) {
        this.at++;
        const params = this.parameters();
        return params === undefined ? undefined : { items, params };
      }
      const item = this.item();
      if (item === undefined) return undefined;
      items.push(item);
      const after = this.peek();
      if (after !== SP && after !== 0x29) return undefined;
    }
  }

  /** An item or an inner list. */
  member(): Member | undefined {
    return this.peek() === 0x28 ? this.innerList() : this.item();
  }
}

/**
 * Parses a dictionary field (RFC 8941 §4.2.2), its members in order, or
 * answers `undefined` when it does not parse, has more than `maxMembers`
 * members, or names a member twice.
 */
export function parseDictionary(
  text: string,
  maxMembers = Infinity,
): Map<string, Member> | undefined {
  const reader = new Reader(text);
  const out = new Map<string, Member>();
  reader.skipSp();
  while (reader.peek() !== -1) {
    const key = reader.key();
    if (key === undefined || out.has(key)) return undefined;
    let member: Member | undefined;
    if (reader.peek() === 0x3d) {
      reader.at++;
      member = reader.member();
    } else {
      const params = reader.parameters();
      member = params === undefined ? undefined : { value: true, params };
    }
    if (member === undefined) return undefined;
    out.set(key, member);
    if (out.size > maxMembers) return undefined;
    reader.skipOws();
    if (reader.peek() === -1) break;
    if (reader.peek() !== 0x2c) return undefined;
    reader.at++;
    reader.skipOws();
    // A trailing comma fails.
    if (reader.peek() === -1) return undefined;
  }
  // Trailing spaces were skipped by the OWS before the end; nothing else may remain.
  return out;
}

/** Serialises a string, or `undefined` when it holds a character a string may not. */
export function serializeString(value: string): string | undefined {
  let out = '"';
  for (let at = 0; at < value.length; at++) {
    const c = value.charCodeAt(at);
    if (c < 0x20 || c > 0x7e) return undefined;
    if (c === 0x22 || c === 0x5c) out += "\\";
    out += value[at];
  }
  return `${out}"`;
}

/** Serialises a bare item (RFC 8941 §4.1.3.1), or `undefined` when it cannot be one. */
export function serializeBareItem(value: BareItem): string | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && Math.abs(value) < 1e15
      ? String(value)
      : undefined;
  }
  if (typeof value === "string") return serializeString(value);
  if (typeof value === "boolean") return value ? "?1" : "?0";
  if (value instanceof Token) {
    const token = value.token;
    const first = token.charCodeAt(0);
    if (!(isAlpha(first) || first === 0x2a)) return undefined;
    for (let at = 1; at < token.length; at++) {
      const c = token.charCodeAt(at);
      if (!isTchar(c) && c !== 0x3a && c !== 0x2f) return undefined;
    }
    return token;
  }
  return `:${toBase64(value)}:`;
}

/** Whether `key` is a Structured Fields key. */
export function isKey(key: string): boolean {
  const reader = new Reader(key);
  return reader.key() === key;
}

/** Serialises parameters, in their order, or `undefined` when one cannot be. */
export function serializeParameters(params: Parameters): string | undefined {
  let out = "";
  for (const [key, value] of params) {
    if (!isKey(key)) return undefined;
    out += `;${key}`;
    if (value === true) continue;
    const item = serializeBareItem(value);
    if (item === undefined) return undefined;
    out += `=${item}`;
  }
  return out;
}

/** Serialises an inner list with its parameters (RFC 8941 §4.1.1.1). */
export function serializeInnerList(list: InnerList): string | undefined {
  const parts: string[] = [];
  for (const item of list.items) {
    const value = serializeBareItem(item.value);
    const params = serializeParameters(item.params);
    if (value === undefined || params === undefined) return undefined;
    parts.push(value + params);
  }
  const params = serializeParameters(list.params);
  return params === undefined ? undefined : `(${parts.join(" ")})${params}`;
}
