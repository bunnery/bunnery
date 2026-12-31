/**
 * Content negotiation on `Accept`, `Accept-Charset`, `Accept-Encoding` and
 * `Accept-Language`, answering as `accepts` 2.0 (Express 5's) over
 * `negotiator` 1.1 does, without either package.
 *
 * The same algorithm, ported step for step (each header split as
 * `content-type` 2.1 splits it, the same priorities and the same order), with
 * three fast paths that change no answer:
 * - a parsed header is kept in a bounded cache keyed by its text (clients
 *   send few distinct values: browsers, `curl`, `fetch`), so a header is split
 *   once rather than per call; a header longer than
 *   {@link CACHED_HEADER_LENGTH} is parsed each time and never kept, so the
 *   cache's memory stays bounded whatever a client sends;
 * - an offered type is parsed once (offered lists come from code);
 * - an offered extension (`"json"`) is looked up in the package's one mime
 *   table, whose common names never load `mime`.
 *
 * Every parsed entry has one fixed shape, and the per-call path allocates
 * nothing but the answer.
 */
import { mimeTypeOf } from "./mimeTable";

/** Entries a cache holds before it is cleared and starts again. */
const CACHE_LIMIT = 256;
/** The longest header (or offered value) a cache keeps; longer ones are parsed per call. */
const CACHED_HEADER_LENGTH = 512;

const SP = 32;
const HTAB = 9;
const SEMI = 59;
const EQ = 61;
const DQUOTE = 34;
const BSLASH = 92;
const COMMA = 44;
/** A stop character no string holds: parse to the end, as `content-type` does without `comma`. */
const NO_STOP = 65536;

/** One element of a header list, as `content-type` 2.1's `parse` gives it. */
interface ParsedValue {
  /** The element's value before its parameters, trimmed, in its own letter case. */
  value: string;
  /** Where the parse stopped: the `,` ending the element, or the end. */
  index: number;
  /** Parameter names (lower case) and values, alternating; the first of a repeated name wins. `null`: none. */
  params: string[] | null;
}

function skipOWS(header: string, index: number, len: number): number {
  while (index < len) {
    const code = header.charCodeAt(index);
    if (code !== SP && code !== HTAB) {
      break;
    }
    index++;
  }
  return index;
}

function trailingOWS(header: string, start: number, end: number): number {
  while (end > start) {
    const code = header.charCodeAt(end - 1);
    if (code !== SP && code !== HTAB) {
      break;
    }
    end--;
  }
  return end;
}

function skipValue(
  header: string,
  index: number,
  len: number,
  stop: number,
): number {
  while (index < len) {
    const code = header.charCodeAt(index);
    if (code === SEMI || code === stop) {
      break;
    }
    index++;
  }
  return index;
}

/** `params` with `key` set to `value` unless it is set already (`content-type`'s first-wins). */
function setParam(
  params: string[] | null,
  key: string,
  value: string,
): string[] {
  if (params === null) {
    return [key, value];
  }
  for (let k = 0; k < params.length; k += 2) {
    if (params[k] === key) {
      return params;
    }
  }
  params.push(key, value);
  return params;
}

/** The value of parameter `key`, or `undefined`. */
function paramOf(params: string[] | null, key: string): string | undefined {
  if (params !== null) {
    for (let k = 0; k < params.length; k += 2) {
      if (params[k] === key) {
        return params[k + 1];
      }
    }
  }
  return undefined;
}

/** `params` without `q`, or `null` when nothing is left. */
function withoutQ(params: string[] | null): string[] | null {
  if (params === null) {
    return null;
  }
  let rest: string[] | null = null;
  for (let k = 0; k < params.length; k += 2) {
    if (params[k] !== "q") {
      (rest ??= []).push(params[k], params[k + 1]);
    }
  }
  return rest;
}

/** `content-type` 2.1's `parse(header, { comma, start })`. */
function parseValue(header: string, start: number, stop: number): ParsedValue {
  const len = header.length;
  let index = skipOWS(header, start, len);
  const valueStart = index;
  index = skipValue(header, index, len, stop);
  const value = header.slice(
    valueStart,
    trailingOWS(header, valueStart, index),
  );
  let params: string[] | null = null;
  parameter: while (index < len) {
    if (header.charCodeAt(index) === stop) {
      break;
    }
    index = skipOWS(header, index + 1, len);
    const keyStart = index;
    while (index < len) {
      const code = header.charCodeAt(index);
      if (code === stop) {
        break parameter;
      }
      if (code === SEMI) {
        continue parameter;
      }
      if (code === EQ) {
        const key = header
          .slice(keyStart, trailingOWS(header, keyStart, index))
          .toLowerCase();
        index = skipOWS(header, index + 1, len);
        if (index < len && header.charCodeAt(index) === DQUOTE) {
          index++;
          let quoted = "";
          while (index < len) {
            const char = header.charCodeAt(index++);
            if (char === DQUOTE) {
              index = skipValue(header, index, len, stop);
              params = setParam(params, key, quoted);
              break;
            }
            if (char === BSLASH && index < len) {
              quoted += header[index++];
              continue;
            }
            quoted += String.fromCharCode(char);
          }
          continue parameter;
        }
        const unquotedStart = index;
        index = skipValue(header, index, len, stop);
        params = setParam(
          params,
          key,
          header.slice(
            unquotedStart,
            trailingOWS(header, unquotedStart, index),
          ),
        );
        continue parameter;
      }
      index++;
    }
  }
  return { value, index, params };
}

/**
 * `negotiator`'s `parseAccept`: each comma-separated element of `header`,
 * its value in the header's own letter case (cut at the length of the
 * lower-cased value, as negotiator cuts it).
 */
function splitHeader(header: string): ParsedValue[] {
  const values: ParsedValue[] = [];
  let index = 0;
  while (index < header.length) {
    const start = skipOWS(header, index, header.length);
    const parsed = parseValue(header, start, COMMA);
    parsed.value = header.slice(
      start,
      start + parsed.value.toLowerCase().length,
    );
    values.push(parsed);
    index = parsed.index + 1;
  }
  return values;
}

/** The `q` of a parsed element, as negotiator reads it: `1` when absent or empty. */
function qualityOf(params: string[] | null): number {
  const q = paramOf(params, "q");
  return q ? Number.parseFloat(q) : 1;
}

/** One accepted media range of an `Accept` header. */
interface MediaSpec {
  /** The type before `/`, in the header's letter case. */
  type: string;
  /** The subtype after `/`, in the header's letter case. */
  subtype: string;
  /** {@link type} lower-cased. */
  typeLower: string;
  /** {@link subtype} lower-cased. */
  subtypeLower: string;
  /** Parameter names other than `q`, lower case; `null` for none. */
  paramKeys: string[] | null;
  /** The parameter values, as written. */
  paramValues: string[] | null;
  /** The parameter values, lower-cased. */
  paramLower: string[] | null;
  /** The quality. */
  q: number;
  /** The range's position among the header's ranges. */
  i: number;
}

/** One accepted charset, coding or language: `negotiator`'s simple specs. */
interface TokenSpec {
  /** The token, in the header's letter case. */
  full: string;
  /** {@link full} lower-cased. */
  lower: string;
  /** For a language, the part before the first `-`, lower-cased; else {@link lower}. */
  prefixLower: string;
  /** The quality. */
  q: number;
  /** The token's position among the header's tokens. */
  i: number;
}

/** An offered type, parsed once: `formatMediaType(contentType.parse(type))`. */
interface OfferedMedia {
  /** The type, lower case. */
  type: string;
  /** The subtype, lower case. */
  subtype: string;
  /** Its parameters other than `q`. */
  params: string[] | null;
}

/** How one offer ranks against a header: negotiator's priority. */
interface Priority {
  /** The matched spec's position (`-1`: none). */
  o: number;
  /** The matched spec's quality (`0`: not acceptable). */
  q: number;
  /** How specific the match is (bits). */
  s: number;
}

/** A cache of parsed values, cleared when it fills. */
function cached<T>(
  cache: Map<string, T>,
  key: string,
  parse: (key: string) => T,
): T {
  const hit = cache.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const value = parse(key);
  if (key.length <= CACHED_HEADER_LENGTH) {
    if (cache.size >= CACHE_LIMIT) {
      cache.clear();
    }
    cache.set(key, value);
  }
  return value;
}

const mediaCache = new Map<string, MediaSpec[]>();
const charsetCache = new Map<string, TokenSpec[]>();
const encodingCache = new Map<string, TokenSpec[]>();
const languageCache = new Map<string, TokenSpec[]>();
const offeredMediaCache = new Map<string, OfferedMedia | null>();
const offeredLanguageCache = new Map<string, TokenSpec | null>();

function parseMediaSpecs(header: string): MediaSpec[] {
  const parsed = splitHeader(header);
  const specs: MediaSpec[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const element = parsed[i];
    const slash = element.value.indexOf("/");
    if (slash === -1) {
      continue;
    }
    const type = element.value.slice(0, slash);
    const subtype = element.value.slice(slash + 1);
    const rest = withoutQ(element.params);
    let keys: string[] | null = null;
    let values: string[] | null = null;
    let lower: string[] | null = null;
    if (rest !== null) {
      keys = [];
      values = [];
      lower = [];
      for (let k = 0; k < rest.length; k += 2) {
        keys.push(rest[k]);
        values.push(rest[k + 1]);
        lower.push(rest[k + 1].toLowerCase());
      }
    }
    specs.push({
      type,
      subtype,
      typeLower: type.toLowerCase(),
      subtypeLower: subtype.toLowerCase(),
      paramKeys: keys,
      paramValues: values,
      paramLower: lower,
      q: qualityOf(element.params),
      i,
    });
  }
  return specs;
}

/** Charsets and codings: the element's whole value is the token. */
function parseTokenSpecs(header: string): TokenSpec[] {
  const parsed = splitHeader(header);
  const specs: TokenSpec[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const element = parsed[i];
    if (!element.value) {
      continue;
    }
    const lower = element.value.toLowerCase();
    specs.push({
      full: element.value,
      lower,
      prefixLower: lower,
      q: qualityOf(element.params),
      i,
    });
  }
  return specs;
}

/** A language token, its prefix the part before the first `-`. */
function languageSpec(value: string, q: number, i: number): TokenSpec {
  const hyphen = value.indexOf("-");
  const prefix = hyphen === -1 ? value : value.slice(0, hyphen);
  return {
    full: value,
    lower: value.toLowerCase(),
    prefixLower: prefix.toLowerCase(),
    q,
    i,
  };
}

function parseLanguageSpecs(header: string): TokenSpec[] {
  const parsed = splitHeader(header);
  const specs: TokenSpec[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const element = parsed[i];
    if (element.value) {
      specs.push(languageSpec(element.value, qualityOf(element.params), i));
    }
  }
  return specs;
}

/** Codings, with `identity` added at the lowest quality when no element covers it. */
function parseEncodingSpecs(header: string): TokenSpec[] {
  const parsed = splitHeader(header);
  const specs: TokenSpec[] = [];
  let hasIdentity = false;
  let minQuality = 1;
  for (let i = 0; i < parsed.length; i++) {
    const element = parsed[i];
    if (!element.value) {
      continue;
    }
    const lower = element.value.toLowerCase();
    const q = qualityOf(element.params);
    specs.push({ full: element.value, lower, prefixLower: lower, q, i });
    hasIdentity ||= lower === "identity" || element.value === "*";
    minQuality = Math.min(minQuality, q || 1);
  }
  if (!hasIdentity) {
    specs.push({
      full: "identity",
      lower: "identity",
      prefixLower: "identity",
      q: minQuality,
      i: parsed.length,
    });
  }
  return specs;
}

function parseOfferedMedia(type: string): OfferedMedia | null {
  const parsed = parseValue(type, 0, NO_STOP);
  const value = parsed.value.toLowerCase();
  const slash = value.indexOf("/");
  if (slash === -1) {
    return null;
  }
  return {
    type: value.slice(0, slash),
    subtype: value.slice(slash + 1),
    params: withoutQ(parsed.params),
  };
}

function parseOfferedLanguage(language: string): TokenSpec | null {
  const value = parseValue(language, 0, NO_STOP).value.toLowerCase();
  return value ? languageSpec(value, 1, 0) : null;
}

/** negotiator's `compareSpecs` on two priorities with their offer positions. */
function better(
  q: number,
  s: number,
  o: number,
  i: number,
  bestQ: number,
  bestS: number,
  bestO: number,
  bestI: number,
): boolean {
  return (bestQ - q || bestS - s || o - bestO || i - bestI) < 0;
}

/** How `offer` ranks against the media ranges of a header (`getMediaTypePriority`). */
function mediaPriority(
  offer: OfferedMedia,
  specs: readonly MediaSpec[],
  priority: Priority,
): void {
  priority.o = -1;
  priority.q = 0;
  priority.s = 0;
  for (let k = 0; k < specs.length; k++) {
    const spec = specs[k];
    let s = 0;
    if (spec.typeLower === offer.type) {
      s |= 4;
    } else if (spec.type !== "*") {
      continue;
    }
    if (spec.subtypeLower === offer.subtype) {
      s |= 2;
    } else if (spec.subtype !== "*") {
      continue;
    }
    const keys = spec.paramKeys;
    if (keys !== null) {
      let all = true;
      for (let j = 0; j < keys.length; j++) {
        if (spec.paramValues![j] === "*") {
          continue;
        }
        const offered = paramOf(offer.params, keys[j]);
        if (spec.paramLower![j] !== (offered || "").toLowerCase()) {
          all = false;
          break;
        }
      }
      if (!all) {
        continue;
      }
      s |= 1;
    }
    if ((priority.s - s || priority.q - spec.q || priority.o - spec.i) < 0) {
      priority.o = spec.i;
      priority.q = spec.q;
      priority.s = s;
    }
  }
}

/** How a charset or coding ranks against a header's tokens. */
function tokenPriority(
  offered: string,
  specs: readonly TokenSpec[],
  priority: Priority,
): void {
  priority.o = -1;
  priority.q = 0;
  priority.s = 0;
  const lower = offered.toLowerCase();
  for (let k = 0; k < specs.length; k++) {
    const spec = specs[k];
    let s = 0;
    if (spec.lower === lower) {
      s |= 1;
    } else if (spec.full !== "*") {
      continue;
    }
    if ((priority.s - s || priority.q - spec.q || priority.o - spec.i) < 0) {
      priority.o = spec.i;
      priority.q = spec.q;
      priority.s = s;
    }
  }
}

/** How a language ranks against a header's languages (`en` matches `en-GB`, and the reverse). */
function languagePriority(
  offered: TokenSpec,
  specs: readonly TokenSpec[],
  priority: Priority,
): void {
  priority.o = -1;
  priority.q = 0;
  priority.s = 0;
  for (let k = 0; k < specs.length; k++) {
    const spec = specs[k];
    let s = 0;
    if (spec.lower === offered.lower) {
      s |= 4;
    } else if (spec.prefixLower === offered.lower) {
      s |= 2;
    } else if (spec.lower === offered.prefixLower) {
      s |= 1;
    } else if (spec.full !== "*") {
      continue;
    }
    if ((priority.s - s || priority.q - spec.q || priority.o - spec.i) < 0) {
      priority.o = spec.i;
      priority.q = spec.q;
      priority.s = s;
    }
  }
}

/** The scratch priority the negotiations fill (the path is synchronous, so one is enough). */
const scratch: Priority = { o: -1, q: 0, s: 0 };

/** The specs' full names, acceptable ones only, best first: negotiator's no-argument lists. */
function sortedNames<T extends { q: number; i: number }>(
  specs: readonly T[],
  name: (spec: T) => string,
): string[] {
  const acceptable = specs.filter((spec) => spec.q > 0);
  acceptable.sort((a, b) => b.q - a.q || a.i - b.i);
  return acceptable.map(name);
}

/** An offered media type (`"json"`, `"text/html"`) as the mime type negotiation compares. */
function offeredMime<T>(type: T): string | false {
  if (typeof type !== "string") {
    return false;
  }
  return type.includes("/") ? type : (mimeTypeOf(type) ?? false);
}

/** A header value as negotiator reads it; a repeated header's lines joined with `, `, as Node joins them. */
export function headerText(
  value: string | string[] | undefined | null,
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return typeof value === "string" ? value : value.join(", ");
}

/**
 * `accepts(req).types()`: every acceptable media range of `accept`, best
 * first. No header is `*\/*`; an empty one accepts nothing.
 */
export function listMediaTypes(accept: string | undefined): string[] {
  const specs = cached(mediaCache, accept ?? "*/*", parseMediaSpecs);
  return sortedNames(specs, (spec) => `${spec.type}/${spec.subtype}`);
}

/**
 * `accepts(req).types(types)`: the best of `types` (media types or
 * extensions, answered as given) for `accept`, else `false`. With no header
 * (or an empty one), the first type.
 */
export function negotiateMediaType<T>(
  accept: string | undefined,
  types: readonly T[],
): T | string | false {
  if (!accept) {
    return types[0];
  }
  const specs = cached(mediaCache, accept, parseMediaSpecs);
  let best = -1;
  let bestOffer: string | undefined;
  let bestQ = 0;
  let bestS = 0;
  let bestO = 0;
  for (let index = 0; index < types.length; index++) {
    const type = types[index];
    const mime = offeredMime(type);
    if (mime === false || typeof type !== "string") {
      continue;
    }
    const offer = cached(offeredMediaCache, mime, parseOfferedMedia);
    if (offer === null) {
      continue;
    }
    mediaPriority(offer, specs, scratch);
    if (!(scratch.q > 0)) {
      continue;
    }
    if (
      best === -1 ||
      better(scratch.q, scratch.s, scratch.o, index, bestQ, bestS, bestO, best)
    ) {
      best = index;
      bestOffer = type;
      bestQ = scratch.q;
      bestS = scratch.s;
      bestO = scratch.o;
    }
  }
  return bestOffer ?? false;
}

/** The best of `offered` against `specs` (`provided[...][0] || false`). */
function negotiateTokens<T>(
  specs: readonly TokenSpec[],
  offered: readonly T[],
  rank: (
    offer: string,
    specs: readonly TokenSpec[],
    priority: Priority,
  ) => boolean,
): string | false {
  let best = -1;
  let bestOffer: string | undefined;
  let bestQ = 0;
  let bestS = 0;
  let bestO = 0;
  for (let index = 0; index < offered.length; index++) {
    const offer = offered[index];
    if (typeof offer !== "string" || !rank(offer, specs, scratch)) {
      continue;
    }
    if (!(scratch.q > 0)) {
      continue;
    }
    if (
      best === -1 ||
      better(scratch.q, scratch.s, scratch.o, index, bestQ, bestS, bestO, best)
    ) {
      best = index;
      bestOffer = offer;
      bestQ = scratch.q;
      bestS = scratch.s;
      bestO = scratch.o;
    }
  }
  return bestOffer || false;
}

function rankToken(
  offer: string,
  specs: readonly TokenSpec[],
  priority: Priority,
): boolean {
  tokenPriority(offer, specs, priority);
  return true;
}

function rankLanguage(
  offer: string,
  specs: readonly TokenSpec[],
  priority: Priority,
): boolean {
  const parsed = cached(offeredLanguageCache, offer, parseOfferedLanguage);
  if (parsed === null) {
    return false;
  }
  languagePriority(parsed, specs, priority);
  return true;
}

/** `accepts(req).charsets()`: no header is `*`. */
export function listCharsets(header: string | undefined): string[] {
  return sortedNames(
    cached(charsetCache, header ?? "*", parseTokenSpecs),
    (spec) => spec.full,
  );
}

/** `accepts(req).charsets(charsets)`. */
export function negotiateCharset<T>(
  header: string | undefined,
  charsets: readonly T[],
): string | false {
  return negotiateTokens(
    cached(charsetCache, header ?? "*", parseTokenSpecs),
    charsets,
    rankToken,
  );
}

/** `accepts(req).encodings()`: no header accepts `identity` alone. */
export function listEncodings(header: string | undefined): string[] {
  return sortedNames(
    cached(encodingCache, header ?? "", parseEncodingSpecs),
    (spec) => spec.full,
  );
}

/** `accepts(req).encodings(encodings)`. */
export function negotiateEncoding<T>(
  header: string | undefined,
  encodings: readonly T[],
): string | false {
  return negotiateTokens(
    cached(encodingCache, header ?? "", parseEncodingSpecs),
    encodings,
    rankToken,
  );
}

/** `accepts(req).languages()`: no header is `*`. */
export function listLanguages(header: string | undefined): string[] {
  return sortedNames(
    cached(languageCache, header ?? "*", parseLanguageSpecs),
    (spec) => spec.full,
  );
}

/** `accepts(req).languages(languages)`. */
export function negotiateLanguage<T>(
  header: string | undefined,
  languages: readonly T[],
): string | false {
  return negotiateTokens(
    cached(languageCache, header ?? "*", parseLanguageSpecs),
    languages,
    rankLanguage,
  );
}

/**
 * The arguments of an `accepts` method, as accepts reads them: a first
 * argument that is an array is the list (the rest ignored), otherwise each
 * argument is a value; a falsy first argument (`undefined`, `""`) means no
 * values, so the method lists.
 */
export function listOf<T>(
  args: readonly T[] | readonly [readonly T[]],
): readonly T[] {
  if (!args[0]) {
    return [];
  }
  return isListArgument(args) ? args[0] : args;
}

/** Whether `args`' first argument is the list itself (`accepts(["json", "html"])`). */
function isListArgument<T>(
  args: readonly T[] | readonly [readonly T[]],
): args is readonly [readonly T[]] {
  return Array.isArray(args[0]);
}

/** A media type negotiation: the best of the types given, or with none every acceptable type. */
export interface AcceptsTypes {
  (types: string[]): string[] | string | false;
  (...types: string[]): string[] | string | false;
}

/** A charset, coding or language negotiation: the best of the values given, or with none every acceptable value. */
export interface AcceptsValues {
  (): string[];
  (values: string[]): string | false;
  (...values: string[]): string | false;
}

/**
 * What `accepts(request)` returns: each negotiation over the request's
 * headers. With no argument (or an empty list) a method lists every
 * acceptable value, best first; with values (a list or spread), it answers
 * the best of them or `false`.
 */
export interface Accepts {
  /** The best of `types` (media types or extensions such as `"json"`, answered as given) for `Accept`, or every acceptable type. */
  type: AcceptsTypes;
  /** Alias of {@link Accepts.type}. */
  types: AcceptsTypes;
  /** The best of the codings given for `Accept-Encoding`, or every acceptable coding. */
  encoding: AcceptsValues;
  /** Alias of {@link Accepts.encoding}. */
  encodings: AcceptsValues;
  /** The best of the charsets given for `Accept-Charset`, or every acceptable charset. */
  charset: AcceptsValues;
  /** Alias of {@link Accepts.charset}. */
  charsets: AcceptsValues;
  /** The best of the languages given for `Accept-Language`, or every acceptable language. */
  language: AcceptsValues;
  /** Alias of {@link Accepts.language}. */
  languages: AcceptsValues;
  /** Alias of {@link Accepts.language}. */
  lang: AcceptsValues;
  /** Alias of {@link Accepts.language}. */
  langs: AcceptsValues;
}

/** Anything carrying request headers: all negotiation reads. */
interface HeadersCarrier {
  /** Lower-cased header names to their values. */
  headers: Record<string, string | string[] | undefined>;
}

/** The {@link Accepts} of one request, reading its headers on each call. */
class RequestAccepts implements Accepts {
  /** The request whose headers are negotiated. */
  readonly #request: HeadersCarrier;

  constructor(request: HeadersCarrier) {
    this.#request = request;
  }

  #header(name: string): string | undefined {
    return headerText(this.#request.headers[name]);
  }

  #types(args: string[] | [string[]]): string[] | string | false {
    const types = listOf(args);
    const accept = this.#header("accept");
    return types.length === 0
      ? listMediaTypes(accept)
      : negotiateMediaType(accept, types);
  }

  #encodings(args: string[] | [string[]]): string[] | string | false {
    const encodings = listOf(args);
    const header = this.#header("accept-encoding");
    return encodings.length === 0
      ? listEncodings(header)
      : negotiateEncoding(header, encodings);
  }

  #charsets(args: string[] | [string[]]): string[] | string | false {
    const charsets = listOf(args);
    const header = this.#header("accept-charset");
    return charsets.length === 0
      ? listCharsets(header)
      : negotiateCharset(header, charsets);
  }

  #languages(args: string[] | [string[]]): string[] | string | false {
    const languages = listOf(args);
    const header = this.#header("accept-language");
    return languages.length === 0
      ? listLanguages(header)
      : negotiateLanguage(header, languages);
  }

  /** {@inheritDoc Accepts.types} */
  types(types: string[]): string[] | string | false;
  types(...types: string[]): string[] | string | false;
  types(...args: string[] | [string[]]): string[] | string | false {
    return this.#types(args);
  }

  /** {@inheritDoc Accepts.type} */
  type(types: string[]): string[] | string | false;
  type(...types: string[]): string[] | string | false;
  type(...args: string[] | [string[]]): string[] | string | false {
    return this.#types(args);
  }

  /** {@inheritDoc Accepts.encodings} */
  encodings(): string[];
  encodings(values: string[]): string | false;
  encodings(...values: string[]): string | false;
  encodings(...args: string[] | [string[]]): string[] | string | false {
    return this.#encodings(args);
  }

  /** {@inheritDoc Accepts.encoding} */
  encoding(): string[];
  encoding(values: string[]): string | false;
  encoding(...values: string[]): string | false;
  encoding(...args: string[] | [string[]]): string[] | string | false {
    return this.#encodings(args);
  }

  /** {@inheritDoc Accepts.charsets} */
  charsets(): string[];
  charsets(values: string[]): string | false;
  charsets(...values: string[]): string | false;
  charsets(...args: string[] | [string[]]): string[] | string | false {
    return this.#charsets(args);
  }

  /** {@inheritDoc Accepts.charset} */
  charset(): string[];
  charset(values: string[]): string | false;
  charset(...values: string[]): string | false;
  charset(...args: string[] | [string[]]): string[] | string | false {
    return this.#charsets(args);
  }

  /** {@inheritDoc Accepts.languages} */
  languages(): string[];
  languages(values: string[]): string | false;
  languages(...values: string[]): string | false;
  languages(...args: string[] | [string[]]): string[] | string | false {
    return this.#languages(args);
  }

  /** {@inheritDoc Accepts.language} */
  language(): string[];
  language(values: string[]): string | false;
  language(...values: string[]): string | false;
  language(...args: string[] | [string[]]): string[] | string | false {
    return this.#languages(args);
  }

  /** {@inheritDoc Accepts.lang} */
  lang(): string[];
  lang(values: string[]): string | false;
  lang(...values: string[]): string | false;
  lang(...args: string[] | [string[]]): string[] | string | false {
    return this.#languages(args);
  }

  /** {@inheritDoc Accepts.langs} */
  langs(): string[];
  langs(values: string[]): string | false;
  langs(...values: string[]): string | false;
  langs(...args: string[] | [string[]]): string[] | string | false {
    return this.#languages(args);
  }
}

/** `accepts(request)`: negotiation over any object with `headers`. */
export function createAccepts(request: HeadersCarrier): Accepts {
  return new RequestAccepts(request);
}
