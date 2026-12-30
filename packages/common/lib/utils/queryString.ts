/**
 * The query-string parse behind `req.query` and `x-www-form-urlencoded`
 * bodies: picoquery, with two things in front of it.
 *
 * - **A flat fast path** ({@link parseFlatQuery}): a string whose keys hold no
 *   `[`, `]` or `.` (and no encoded bracket) is split here, with the native
 *   `decodeURIComponent` only where a `%` is present, into the same
 *   null-prototype object picoquery builds. Anything else falls through.
 * - **An array index limit** ({@link parseNestedQuery}): an array index of the
 *   limit or more, and any numeric-looking key that is not a plain index
 *   (`01`, `1e3`, ` 1`, `-1`), is kept as an object key instead of an array
 *   slot, the way qs does with its `arrayLimit`: `a[99]=x` is
 *   `{ a: { "99": "x" } }`, and `a[0]=x&a[99]=y` is
 *   `{ a: { "0": "x", "99": "y" } }`. A string with no such key, the usual
 *   case, goes to picoquery unchanged; one with such a key is parsed by
 *   {@link parseCappedQuery}, a port of picoquery 2.5's `parse` (MIT, James
 *   Garbutt) that differs from it only there.
 *
 * Both give exactly picoquery's answers for every input they do not change;
 * `__tests__/queryString.test.ts` checks that against the real package on
 * fuzzed inputs.
 */
import { defaultOptions, parse as picoqueryParse } from "picoquery";
import { nullRecord } from "./nullRecord";

/**
 * A value of a parsed query string or urlencoded body: a scalar, a list of
 * values (`a=1&a=2`, `a[]=1`), or an object of them (`a[b]=1`, `a.b=1`).
 * The default parser produces strings only; a custom `valueDeserializer` may
 * answer the JSON scalars too (`"5"` read as `5`).
 *
 * This is the reading side. @bunnery/client's `QueryValue` is the writing
 * side, what a client may put into a query string (a `Date`, a `bigint`,
 * `undefined`), and is a different type.
 */
export type QueryValue =
  | string
  | number
  | boolean
  | null
  | QueryValue[]
  | { [key: string]: QueryValue };

/**
 * What the query parser answers: an object of {@link QueryValue}s, on
 * picoquery's null prototype, so `constructor` or `__proto__` is plain data.
 */
export type ParsedQuery = Record<string, QueryValue>;

/**
 * picoquery's parse options, with `valueDeserializer` answering a
 * {@link QueryValue}.
 */
export type QueryParseOptions = Omit<
  NonNullable<Parameters<typeof picoqueryParse>[1]>,
  "valueDeserializer"
> & {
  /**
   * Turns each value's text into the value stored. picoquery's default keeps
   * the text as it is.
   */
  valueDeserializer?: (value: string, key: PropertyKey) => QueryValue;
};

/** picoquery's default `valueDeserializer`: the value's text as it is. */
const keepValueText = (value: string): QueryValue => value;

/** picoquery's parse, typed by what it answers. */
export function picoquery(
  input: string,
  options?: QueryParseOptions,
): ParsedQuery {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- picoquery's parse answers strings (or the valueDeserializer's QueryValue), arrays and records; its declaration says unknown
  return picoqueryParse(input, options) as ParsedQuery;
}

/**
 * Where array indices stop: an index of `base` or more is an object key.
 * With `perPair`, the limit is the larger of `base` and the number of pairs
 * in the string, so every pair can still land in one array.
 */
export interface ArrayIndexLimit {
  /** The smallest index kept as an object key. */
  readonly base: number;
  /** Raise the limit to the number of pairs in the string. */
  readonly perPair: boolean;
}

/**
 * The limit for query strings: qs's default `arrayLimit`, which Express's
 * extended query parser uses. Indices 0 to 19 build arrays.
 */
export const QUERY_ARRAY_LIMIT: ArrayIndexLimit = Object.freeze({
  base: 20,
  perPair: false,
});

/**
 * The limit for urlencoded bodies: body-parser's, `max(100, pairs)`, which
 * Express's `urlencoded()` gives qs. A form with more indexed rows than 100
 * still parses them as an array, because the limit grows with the pairs sent.
 */
export const URLENCODED_ARRAY_LIMIT: ArrayIndexLimit = Object.freeze({
  base: 100,
  perPair: true,
});

/**
 * The prototype of every record picoquery answers (one shared null-prototype
 * object), so a record built here has the same shape as one it built.
 */
const QUERY_PROTOTYPE = Reflect.getPrototypeOf(picoqueryParse("", {}));

/** `+`, which a key or value reads as a space. */
const PLUS = /\+/g;

/** The default pair delimiter, `&`. */
const AMPERSAND = 38;

/**
 * `decodeURIComponent`, keeping the input when it is malformed (or decodes
 * to nothing), as picoquery's decoder does.
 */
function decodeComponent(text: string): string {
  try {
    const decoded = decodeURIComponent(text);
    return decoded === "" ? text : decoded;
  } catch {
    return text;
  }
}

/**
 * Whether the options give the flat fast path picoquery's answer: repeated
 * keys collect into arrays with the `repeat` syntax (under `bracket`,
 * picoquery reads a `[]` even inside a value), the delimiter is `&`, and no
 * key or value deserializer is set.
 */
export function flatFastPathApplies(options: QueryParseOptions): boolean {
  const { delimiter } = options;
  return (
    options.arrayRepeat === true &&
    options.arrayRepeatSyntax !== "bracket" &&
    (delimiter === undefined || delimiter === "&" || delimiter === AMPERSAND) &&
    options.keyDeserializer === undefined &&
    options.valueDeserializer === undefined
  );
}

/**
 * Where the last {@link parseFlatQuery} that answered `undefined` stopped:
 * the start of the pair it could not read, with the pairs before it already
 * in `partial`, or `at: -1` for an encoded bracket. Read (and cleared) by
 * {@link parseDefaultQueryString} straight after the call, so the nested
 * parse goes on from there instead of reading the string again.
 */
const flatStop: {
  /** The index the bailing pair starts at, or `-1` for an encoded bracket. */
  at: number;
  /** The record holding the pairs read before it, if any. */
  partial: ParsedQuery | undefined;
} = { at: 0, partial: undefined };

/**
 * Parses a query string whose keys hold no `[`, `]` or `.` and which has no
 * `%5B`/`%5D` anywhere, with repeated keys collected into arrays: picoquery's
 * answer for it, built without it. Answers `undefined` for any other
 * string, noting in {@link flatStop} where it stopped (the caller then
 * parses the rest, or all of it).
 *
 * The string is taken as it arrives, before the encoded nesting brackets are
 * decoded: a `%5B` or `%5D` anywhere falls through, so the caller's bracket
 * decoding still applies to it.
 */
export function parseFlatQuery(input: string): ParsedQuery | undefined {
  // Made at the first pair's end, so a string that falls through at once
  // allocates nothing.
  let out: ParsedQuery | undefined;
  const length = input.length;
  let start = 0;
  while (start <= length) {
    let equals = -1;
    let keyDecode = false;
    let keyPlus = false;
    let valueDecode = false;
    let valuePlus = false;
    // One pass to the pair's `&` (or the end), reading every character.
    let end = start;
    for (; end < length; end++) {
      const c = input.charCodeAt(end);
      if (c === AMPERSAND) {
        break;
      }
      if (c === 37) {
        // `%5B`/`%5D` (either case) is a bracket to the caller's decoding.
        const next = input.charCodeAt(end + 1);
        const hex = input.charCodeAt(end + 2) | 0x20;
        if (next === 53 && (hex === 98 || hex === 100)) {
          flatStop.at = -1;
          flatStop.partial = undefined;
          return undefined;
        }
        if (equals === -1) {
          keyDecode = true;
        } else {
          valueDecode = true;
        }
      } else if (equals === -1) {
        if (c === 61) {
          equals = end;
        } else if (c === 91 || c === 93 || c === 46) {
          flatStop.at = start;
          flatStop.partial = out;
          return undefined;
        } else if (c === 43) {
          keyPlus = true;
        }
      } else if (c === 43) {
        valuePlus = true;
      }
    }
    const keyEnd = equals === -1 ? end : equals;
    let key = "";
    if (keyEnd > start) {
      key = input.slice(start, keyEnd);
      if (keyPlus) {
        key = key.replace(PLUS, " ");
      }
      if (keyDecode) {
        key = decodeComponent(key);
      }
    }
    if (equals !== -1 || key !== "") {
      let value = "";
      if (equals !== -1) {
        value = input.slice(equals + 1, end);
        if (valuePlus) {
          value = value.replace(PLUS, " ");
        }
        if (valueDecode) {
          value = decodeComponent(value);
        }
      }
      out ??= nullRecord<QueryValue>(QUERY_PROTOTYPE);
      const current = out[key];
      if (current === undefined) {
        out[key] = value;
      } else if (Array.isArray(current)) {
        current.push(value);
      } else {
        out[key] = [current, value];
      }
    }
    start = end + 1;
  }
  return out ?? nullRecord<QueryValue>(QUERY_PROTOTYPE);
}

/** The delimiter's character code, as picoquery reads the option. */
function delimiterCode(options: QueryParseOptions): number {
  const delimiter = options.delimiter ?? defaultOptions.delimiter;
  return typeof delimiter === "string" ? delimiter.charCodeAt(0) : delimiter;
}

/**
 * Whether a character may begin a key picoquery reads as a number (one where
 * `key * 0 === 0`) that is not a plain index: whitespace (which `Number()`
 * trims), `+` (a space in a key), `-`, `.` and `%` (which may decode to any
 * of them, or to a digit), and the spaces outside ASCII that `Number()`
 * trims as well. Digits are checked on their own.
 */
export function mayStartNumber(c: number): boolean {
  if (c < 128) {
    return (
      (c >= 9 && c <= 13) ||
      c === 32 ||
      c === 37 ||
      c === 43 ||
      c === 45 ||
      c === 46
    );
  }
  return (
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000 ||
    c === 0xfeff
  );
}

/**
 * Whether the string may hold a key the array index limit changes: in a
 * key, a part after a `[`, `]` or `.` that reads as a number and is not a
 * plain index under `limit`. Conservative: a `true` costs only the slower,
 * capped parse, which answers as picoquery does wherever nothing is capped;
 * a `false` is exact, since then picoquery parses the string.
 */
export function mayHoldLargeIndex(
  input: string,
  delimiter: number,
  limit: number,
): boolean {
  const length = input.length;
  const delimiterText = String.fromCharCode(delimiter);
  let start = 0;
  // Pair by pair: only the key, up to its first `=`, is read; the value is
  // skipped with `indexOf`.
  while (start < length) {
    let end = input.indexOf(delimiterText, start);
    if (end === -1) {
      end = length;
    }
    for (let i = start; i < end; i++) {
      const c = input.charCodeAt(i);
      if (c === 61) {
        break;
      }
      if (c !== 91 && c !== 93 && c !== 46) {
        continue;
      }
      const first = i + 1 < end ? input.charCodeAt(i + 1) : -1;
      if (first >= 48 && first <= 57) {
        // A run of digits: a plain index under the limit, then the part ends.
        let at = i + 1;
        let value = 0;
        while (at < end) {
          const digit = input.charCodeAt(at) - 48;
          if (digit < 0 || digit > 9) {
            break;
          }
          value = value * 10 + digit;
          if (value >= limit || (at > i + 1 && first === 48)) {
            return true;
          }
          at++;
        }
        if (at < end) {
          const after = input.charCodeAt(at);
          if (after !== 61 && after !== 91 && after !== 93 && after !== 46) {
            return true;
          }
        }
        i = at - 1;
      } else if (mayStartNumber(first)) {
        return true;
      }
    }
    start = end + 1;
  }
  return false;
}

/**
 * The scan for the two limits the parsers use, as one regular expression
 * over the whole string with `&` between pairs: a `[`, `]` or `.` followed by
 * a character that may start a number, a leading zero before a digit, a run
 * of digits at or above the limit, or digits followed by anything but `&`,
 * `=`, `[`, `]` or `.`. It reads values too, so it answers `true` wherever
 * the key-only scan does (and on a few values, which then only cost the
 * capped parse). Native matching makes it faster than the loop on a
 * typical nested query; its class names the spaces one by one, since a whole
 * non-ASCII range made it about twice as slow.
 */
const LARGE_INDEX_20 =
  /[.[\]](?:[\t\n\v\f\r %+\-.\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]|0\d|[2-9]\d|1\d\d|\d+[^\d&=.[\]])/;
/** {@link LARGE_INDEX_20} for a limit of 100. */
const LARGE_INDEX_100 =
  /[.[\]](?:[\t\n\v\f\r %+\-.\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]|0\d|[1-9]\d\d|\d+[^\d&=.[\]])/;

/**
 * Whether the string may hold a key the array index limit changes: the
 * regular expression where one is built for the delimiter and limit, and
 * {@link mayHoldLargeIndex} otherwise.
 */
export function mayHoldCappedKey(
  input: string,
  delimiter: number,
  limit: number,
): boolean {
  if (delimiter === AMPERSAND) {
    if (limit === 20) {
      return LARGE_INDEX_20.test(input);
    }
    if (limit === 100) {
      return LARGE_INDEX_100.test(input);
    }
  }
  return mayHoldLargeIndex(input, delimiter, limit);
}

/** How many pairs the string holds: one more than its delimiters. */
function countPairs(input: string, delimiter: number): number {
  let pairs = 1;
  for (let i = 0; i < input.length; i++) {
    if (input.charCodeAt(i) === delimiter) {
      pairs++;
    }
  }
  return pairs;
}

/**
 * Parses a query string with picoquery, keeping array indices at or above
 * the limit (and numeric-looking keys that are not plain indices) as object
 * keys. For a string where the limit changes nothing, this is picoquery's
 * own parse.
 */
export function parseNestedQuery(
  input: string,
  options: QueryParseOptions,
  limit: ArrayIndexLimit,
): ParsedQuery {
  if (options.nesting === false) {
    // No nesting: no array is ever built from a key.
    return picoquery(input, options);
  }
  if (defaultNestedParseApplies(options)) {
    return parseDefaultNestedQuery(
      input,
      options.arrayRepeatSyntax === "bracket",
      limit,
      false,
    );
  }
  const delimiter = delimiterCode(options);
  // A custom key deserializer can turn any key into a number, so the string
  // alone cannot say no key is capped.
  if (
    options.keyDeserializer === undefined &&
    !mayHoldCappedKey(input, delimiter, limit.base)
  ) {
    return picoquery(input, options);
  }
  const max = limit.perPair
    ? Math.max(limit.base, countPairs(input, delimiter))
    : limit.base;
  return parseCappedQuery(input, options, max);
}

/** The keys picoquery never descends through. */
function isPrototypeKey(value: PropertyKey): boolean {
  return (
    value === "__proto__" || value === "constructor" || value === "prototype"
  );
}

/** Whether picoquery reads a key as a number, and so builds an array for it. */
function isNumericKey(key: PropertyKey): boolean {
  return (
    typeof key === "number" ||
    (typeof key === "string" && Number(key) * 0 === 0 && !key.includes("."))
  );
}

/** Whether a key is a plain array index below `limit`: `0`, `7`, `19`. */
function isAllowedIndex(key: string, limit: number): boolean {
  if (key.length === 0) {
    return false;
  }
  if (key.charCodeAt(0) === 48) {
    return key.length === 1 && limit > 0;
  }
  let value = 0;
  for (let i = 0; i < key.length; i++) {
    const digit = key.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) {
      return false;
    }
    value = value * 10 + digit;
    if (value >= limit) {
      return false;
    }
  }
  return true;
}

/**
 * Whether `key` may not be an index of an array: it reads as a number (as
 * picoquery reads a string key; a number from a key deserializer by its
 * string form) and is not a plain index below `limit`.
 */
function isCappedKey(key: PropertyKey, limit: number): boolean {
  const text = typeof key === "number" ? String(key) : key;
  return (
    typeof text === "string" &&
    Number(text) * 0 === 0 &&
    !text.includes(".") &&
    !isAllowedIndex(text, limit)
  );
}

/** An array's entries as an object: its indices, then any other keys. */
function arrayToObject(array: QueryValue[]): Container {
  const record: Container = {};
  for (const [key, value] of Object.entries(array)) {
    record[key] = value;
  }
  return record;
}

/**
 * picoquery's test for a list it appends a repeated key to: a value with a
 * truthy `pop`. A record holding a `pop` key passes too, as in picoquery,
 * whose `push` then throws.
 */
function isPicoqueryList(value: QueryValue): value is QueryValue[] {
  return (
    typeof value === "object" &&
    value !== null &&
    "pop" in value &&
    Boolean(Reflect.get(value, "pop"))
  );
}

/** A container picoquery's parse descends into: a record or an array. */
type Container = Record<PropertyKey, QueryValue>;

/**
 * picoquery's `getDeepObject` with the limit: the container `obj[key]`
 * holding `nextKey`, created when missing. An array is created only for a
 * key the limit allows; for any other numeric key the container is an
 * object, and an array already there becomes one.
 */
function getDeepContainer(
  obj: Container,
  key: PropertyKey,
  nextKey: PropertyKey,
  forceObject: boolean | undefined,
  limit: number,
): Container {
  if (isPrototypeKey(key)) {
    return obj;
  }
  const current = obj[key];
  if (typeof current === "object" && current !== null) {
    if (Array.isArray(current) && isCappedKey(nextKey, limit)) {
      return (obj[key] = arrayToObject(current));
    }
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the port of picoquery's parse descends records and arrays alike by key, as picoquery does, and answers what picoquery answers
    return current as Container;
  }
  if (!forceObject && isNumericKey(nextKey)) {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the port of picoquery's parse descends records and arrays alike by key, as picoquery does, and answers what picoquery answers
    return (obj[key] = isCappedKey(nextKey, limit) ? {} : []) as Container;
  }
  return (obj[key] = {});
}

/**
 * picoquery 2.5's `parse`, ported, with the array index limit: identical to
 * it except that an array never holds a key {@link isCappedKey} refuses (it
 * becomes an object first). Used only for strings that may hold such a key.
 *
 * picoquery is MIT-licensed, Copyright (c) James Garbutt.
 */
export function parseCappedQuery(
  input: string,
  options: QueryParseOptions,
  limit: number,
): ParsedQuery {
  const {
    valueDeserializer = keepValueText,
    keyDeserializer = defaultOptions.keyDeserializer,
    arrayRepeatSyntax = defaultOptions.arrayRepeatSyntax,
    nesting = defaultOptions.nesting,
    arrayRepeat = defaultOptions.arrayRepeat,
    nestingSyntax = defaultOptions.nestingSyntax,
    delimiter = defaultOptions.delimiter,
  } = options;
  const charDelimiter =
    typeof delimiter === "string" ? delimiter.charCodeAt(0) : delimiter;
  const isJsNestingSyntax = nestingSyntax === "js";
  const result = nullRecord<QueryValue>(QUERY_PROTOTYPE);
  const inputLength = input.length;
  let value = "";
  let startingIndex = -1;
  let equalityIndex = -1;
  let keySeparatorIndex = -1;
  let currentObj: Container = result;
  // Where `currentObj` is stored, so an array can be swapped for an object.
  let parentObj: Container | undefined;
  let parentKey: PropertyKey = "";
  let lastKey: PropertyKey | undefined;
  let currentKey: PropertyKey = "";
  let shouldDecodeKey = false;
  let shouldDecodeValue = false;
  let keyHasPlus = false;
  let valueHasPlus = false;
  let keyIsDot = false;
  let arrayRepeatBracketIndex = -1;
  let prevIndex = -1;
  let prevChar = -1;

  const keySlice = (from: number, to: number): string => {
    let chunk = input.substring(from, to);
    if (keyHasPlus) {
      chunk = chunk.replace(PLUS, " ");
    }
    if (shouldDecodeKey) {
      chunk = decodeComponent(chunk);
    }
    return chunk;
  };
  // `index` syntax can move to a key it never descended for, so the
  // container in hand may be an array that must not take `key`: it becomes
  // an object, in its parent, first.
  const fitKey = (key: PropertyKey): void => {
    if (
      parentObj !== undefined &&
      Array.isArray(currentObj) &&
      isCappedKey(key, limit)
    ) {
      currentObj = parentObj[parentKey] = arrayToObject(currentObj);
    }
  };
  const descend = (
    key: PropertyKey,
    nextKey: PropertyKey,
    forceObject: boolean | undefined,
  ): void => {
    fitKey(key);
    const next = getDeepContainer(currentObj, key, nextKey, forceObject, limit);
    if (next !== currentObj) {
      parentObj = currentObj;
      parentKey = key;
      currentObj = next;
    }
  };

  for (let i = 0; i < inputLength + 1; i++) {
    const c = i !== inputLength ? input.charCodeAt(i) : charDelimiter;
    if (c === charDelimiter) {
      const hasBothKeyValuePair = equalityIndex > startingIndex;
      if (!hasBothKeyValuePair) {
        equalityIndex = i;
      }
      if (keySeparatorIndex !== equalityIndex - 1) {
        currentKey = keyDeserializer(
          keySlice(
            keySeparatorIndex + 1,
            arrayRepeatBracketIndex > -1
              ? arrayRepeatBracketIndex
              : equalityIndex,
          ),
        );
        if (lastKey !== undefined) {
          descend(lastKey, currentKey, isJsNestingSyntax && keyIsDot);
        }
      }
      if (hasBothKeyValuePair || currentKey !== "") {
        if (hasBothKeyValuePair) {
          value = input.slice(equalityIndex + 1, i);
          if (valueHasPlus) {
            value = value.replace(PLUS, " ");
          }
          if (shouldDecodeValue) {
            value = decodeComponent(value);
          }
        }
        fitKey(currentKey);
        const newValue = valueDeserializer(value, currentKey);
        if (arrayRepeat) {
          const currentValue = currentObj[currentKey];
          if (currentValue === undefined) {
            currentObj[currentKey] =
              arrayRepeatBracketIndex > -1 ? [newValue] : newValue;
          } else if (isPicoqueryList(currentValue)) {
            currentValue.push(newValue);
          } else {
            currentObj[currentKey] = [currentValue, newValue];
          }
        } else {
          currentObj[currentKey] = newValue;
        }
      }
      value = "";
      startingIndex = i;
      equalityIndex = i;
      shouldDecodeKey = false;
      shouldDecodeValue = false;
      keyHasPlus = false;
      valueHasPlus = false;
      keyIsDot = false;
      arrayRepeatBracketIndex = -1;
      keySeparatorIndex = i;
      currentObj = result;
      parentObj = undefined;
      lastKey = undefined;
      currentKey = "";
    } else if (c === 93) {
      if (arrayRepeat && arrayRepeatSyntax === "bracket" && prevChar === 91) {
        arrayRepeatBracketIndex = prevIndex;
      }
      if (
        nesting &&
        (nestingSyntax === "index" || isJsNestingSyntax) &&
        equalityIndex <= startingIndex
      ) {
        if (keySeparatorIndex !== prevIndex) {
          currentKey = keyDeserializer(keySlice(keySeparatorIndex + 1, i));
          if (lastKey !== undefined) {
            descend(lastKey, currentKey, undefined);
          }
          lastKey = currentKey;
          keyHasPlus = false;
          shouldDecodeKey = false;
        }
        keySeparatorIndex = i;
        keyIsDot = false;
      }
    } else if (c === 46) {
      if (
        nesting &&
        (nestingSyntax === "dot" || isJsNestingSyntax) &&
        equalityIndex <= startingIndex
      ) {
        if (keySeparatorIndex !== prevIndex) {
          currentKey = keyDeserializer(keySlice(keySeparatorIndex + 1, i));
          if (lastKey !== undefined) {
            descend(lastKey, currentKey, isJsNestingSyntax);
          }
          lastKey = currentKey;
          keyHasPlus = false;
          shouldDecodeKey = false;
        }
        keyIsDot = true;
        keySeparatorIndex = i;
      }
    } else if (c === 91) {
      if (
        nesting &&
        (nestingSyntax === "index" || isJsNestingSyntax) &&
        equalityIndex <= startingIndex
      ) {
        if (keySeparatorIndex !== prevIndex) {
          currentKey = keyDeserializer(keySlice(keySeparatorIndex + 1, i));
          if (isJsNestingSyntax && lastKey !== undefined) {
            descend(lastKey, currentKey, isJsNestingSyntax);
          }
          lastKey = currentKey;
          keyHasPlus = false;
          shouldDecodeKey = false;
          keyIsDot = false;
        }
        keySeparatorIndex = i;
      }
    } else if (c === 61) {
      if (equalityIndex <= startingIndex) {
        equalityIndex = i;
      } else {
        shouldDecodeValue = true;
      }
    } else if (c === 43) {
      if (equalityIndex > startingIndex) {
        valueHasPlus = true;
      } else {
        keyHasPlus = true;
      }
    } else if (c === 37) {
      if (equalityIndex > startingIndex) {
        shouldDecodeValue = true;
      } else {
        shouldDecodeKey = true;
      }
    }
    prevIndex = i;
    prevChar = c;
  }
  return result;
}

/**
 * Whether {@link parseDefaultNestedQuery} gives the answer for these
 * options: `&` between pairs, `js` nesting, repeated keys collected, and no
 * key or value deserializer.
 */
export function defaultNestedParseApplies(options: QueryParseOptions): boolean {
  const { delimiter } = options;
  return (
    options.nesting !== false &&
    options.nestingSyntax === "js" &&
    options.arrayRepeat === true &&
    (delimiter === undefined || delimiter === "&" || delimiter === AMPERSAND) &&
    options.keyDeserializer === undefined &&
    options.valueDeserializer === undefined
  );
}

/**
 * Whether `key` is capped under `limit`, counting the pairs for a per-pair
 * limit only once a key reaches the base (most strings never do).
 */
function isCappedUnder(
  key: string,
  input: string,
  limit: ArrayIndexLimit,
): boolean {
  // A plain index below the base is the common case, and never capped; the
  // rest are capped when they read as a number (`key * 0` is `Number(key) * 0`).
  if (
    isAllowedIndex(key, limit.base) ||
    Number(key) * 0 !== 0 ||
    key.includes(".")
  ) {
    return false;
  }
  return (
    !limit.perPair ||
    !isAllowedIndex(key, Math.max(limit.base, countPairs(input, AMPERSAND)))
  );
}

/**
 * {@link parseCappedQuery} for the options {@link defaultNestedParseApplies}
 * accepts, with those options fixed: the same answer, without the per-call
 * option reads, deserializer calls or closures, so it costs no more than
 * picoquery's own parse and needs no scan before it.
 *
 * With `stopAtEncodedBracket`, answers `undefined` at the first `%5B` or
 * `%5D` (either case), having built nothing the caller keeps: such a string
 * is parsed after the bracket decoding instead. `from` and `into` go on
 * from a pair's start, into the record holding the pairs before it.
 */
export function parseDefaultNestedQuery(
  input: string,
  bracketRepeat: boolean,
  limit: ArrayIndexLimit,
  stopAtEncodedBracket: false,
  from?: number,
  into?: ParsedQuery,
): ParsedQuery;
export function parseDefaultNestedQuery(
  input: string,
  bracketRepeat: boolean,
  limit: ArrayIndexLimit,
  stopAtEncodedBracket: boolean,
  from?: number,
  into?: ParsedQuery,
): ParsedQuery | undefined;
export function parseDefaultNestedQuery(
  input: string,
  bracketRepeat: boolean,
  limit: ArrayIndexLimit,
  stopAtEncodedBracket: boolean,
  from = 0,
  into?: ParsedQuery,
): ParsedQuery | undefined {
  const result = into ?? nullRecord<QueryValue>(QUERY_PROTOTYPE);
  const inputLength = input.length;
  let value = "";
  // At `from`, the state just after the `&` before it (or at the start).
  let startingIndex = from - 1;
  let equalityIndex = from - 1;
  let keySeparatorIndex = from - 1;
  let currentObj: Container = result;
  // Where `currentObj` is stored, so an array can be swapped for an object.
  let parentObj: Container | undefined;
  let parentKey = "";
  let lastKey: string | undefined;
  let currentKey = "";
  let shouldDecodeKey = false;
  let shouldDecodeValue = false;
  let keyHasPlus = false;
  let valueHasPlus = false;
  let keyIsDot = false;
  let arrayRepeatBracketIndex = -1;
  let prevIndex = from - 1;
  let prevChar = from === 0 ? -1 : AMPERSAND;
  let next: Container;

  for (let i = from; i < inputLength + 1; i++) {
    const c = i !== inputLength ? input.charCodeAt(i) : AMPERSAND;
    if (c === AMPERSAND) {
      const hasBothKeyValuePair = equalityIndex > startingIndex;
      if (!hasBothKeyValuePair) {
        equalityIndex = i;
      }
      if (keySeparatorIndex !== equalityIndex - 1) {
        currentKey = input.substring(
          keySeparatorIndex + 1,
          arrayRepeatBracketIndex > -1
            ? arrayRepeatBracketIndex
            : equalityIndex,
        );
        if (keyHasPlus) {
          currentKey = currentKey.replace(PLUS, " ");
        }
        if (shouldDecodeKey) {
          currentKey = decodeComponent(currentKey);
        }
        if (lastKey !== undefined) {
          if (
            parentObj !== undefined &&
            Array.isArray(currentObj) &&
            isCappedUnder(lastKey, input, limit)
          ) {
            currentObj = parentObj[parentKey] = arrayToObject(currentObj);
          }
          next = getDeepNested(
            currentObj,
            lastKey,
            currentKey,
            keyIsDot,
            input,
            limit,
          );
          if (next !== currentObj) {
            parentObj = currentObj;
            parentKey = lastKey;
            currentObj = next;
          }
        }
      }
      if (hasBothKeyValuePair || currentKey !== "") {
        if (hasBothKeyValuePair) {
          value = input.slice(equalityIndex + 1, i);
          if (valueHasPlus) {
            value = value.replace(PLUS, " ");
          }
          if (shouldDecodeValue) {
            value = decodeComponent(value);
          }
        }
        if (
          parentObj !== undefined &&
          Array.isArray(currentObj) &&
          isCappedUnder(currentKey, input, limit)
        ) {
          currentObj = parentObj[parentKey] = arrayToObject(currentObj);
        }
        const currentValue = currentObj[currentKey];
        if (currentValue === undefined) {
          currentObj[currentKey] =
            arrayRepeatBracketIndex > -1 ? [value] : value;
        } else if (isPicoqueryList(currentValue)) {
          currentValue.push(value);
        } else {
          currentObj[currentKey] = [currentValue, value];
        }
      }
      value = "";
      startingIndex = i;
      equalityIndex = i;
      shouldDecodeKey = false;
      shouldDecodeValue = false;
      keyHasPlus = false;
      valueHasPlus = false;
      keyIsDot = false;
      arrayRepeatBracketIndex = -1;
      keySeparatorIndex = i;
      currentObj = result;
      parentObj = undefined;
      lastKey = undefined;
      currentKey = "";
    } else if (c === 93 || c === 46 || c === 91) {
      if (c === 93 && bracketRepeat && prevChar === 91) {
        arrayRepeatBracketIndex = prevIndex;
      }
      if (equalityIndex <= startingIndex) {
        if (keySeparatorIndex !== prevIndex) {
          currentKey = input.substring(keySeparatorIndex + 1, i);
          if (keyHasPlus) {
            currentKey = currentKey.replace(PLUS, " ");
          }
          if (shouldDecodeKey) {
            currentKey = decodeComponent(currentKey);
          }
          if (lastKey !== undefined) {
            if (
              parentObj !== undefined &&
              Array.isArray(currentObj) &&
              isCappedUnder(lastKey, input, limit)
            ) {
              currentObj = parentObj[parentKey] = arrayToObject(currentObj);
            }
            // `.` and `[` force an object (picoquery's `js` syntax); `]` does not.
            next = getDeepNested(
              currentObj,
              lastKey,
              currentKey,
              c !== 93,
              input,
              limit,
            );
            if (next !== currentObj) {
              parentObj = currentObj;
              parentKey = lastKey;
              currentObj = next;
            }
          }
          lastKey = currentKey;
          keyHasPlus = false;
          shouldDecodeKey = false;
          if (c === 91) {
            keyIsDot = false;
          }
        }
        keySeparatorIndex = i;
        if (c === 46) {
          keyIsDot = true;
        } else if (c === 93) {
          keyIsDot = false;
        }
      }
    } else if (c === 61) {
      if (equalityIndex <= startingIndex) {
        equalityIndex = i;
      } else {
        shouldDecodeValue = true;
      }
    } else if (c === 43) {
      if (equalityIndex > startingIndex) {
        valueHasPlus = true;
      } else {
        keyHasPlus = true;
      }
    } else if (c === 37) {
      if (stopAtEncodedBracket && input.charCodeAt(i + 1) === 53) {
        const hex = input.charCodeAt(i + 2) | 0x20;
        if (hex === 98 || hex === 100) {
          return undefined;
        }
      }
      if (equalityIndex > startingIndex) {
        shouldDecodeValue = true;
      } else {
        shouldDecodeKey = true;
      }
    }
    prevIndex = i;
    prevChar = c;
  }
  return result;
}

/** {@link getDeepContainer} with a string key and a per-pair-aware limit. */
function getDeepNested(
  obj: Container,
  key: string,
  nextKey: string,
  forceObject: boolean,
  input: string,
  limit: ArrayIndexLimit,
): Container {
  if (isPrototypeKey(key)) {
    return obj;
  }
  const current = obj[key];
  if (typeof current === "object" && current !== null) {
    if (Array.isArray(current) && isCappedUnder(nextKey, input, limit)) {
      return (obj[key] = arrayToObject(current));
    }
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the port of picoquery's parse descends records and arrays alike by key, as picoquery does, and answers what picoquery answers
    return current as Container;
  }
  // picoquery's test for a key that makes an array (`key * 0` is
  // `Number(key) * 0`).
  if (!forceObject && Number(nextKey) * 0 === 0 && !nextKey.includes(".")) {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the port of picoquery's parse descends records and arrays alike by key, as picoquery does, and answers what picoquery answers
    return (obj[key] = isCappedUnder(nextKey, input, limit)
      ? {}
      : []) as Container;
  }
  return (obj[key] = {});
}

/**
 * Parses a query string under the default options (`js` nesting, `repeat`
 * syntax, `&`, no deserializers): the flat fast path, going on with the
 * nested parse from the pair it stopped at. Answers `undefined` only for a
 * string holding an encoded bracket, which the caller parses after the
 * bracket decoding.
 */
export function parseDefaultQueryString(
  input: string,
  limit: ArrayIndexLimit,
): ParsedQuery | undefined {
  const flat = parseFlatQuery(input);
  if (flat !== undefined) {
    return flat;
  }
  const { at, partial } = flatStop;
  flatStop.partial = undefined;
  if (at === -1) {
    return undefined;
  }
  return parseDefaultNestedQuery(input, false, limit, true, at, partial);
}
