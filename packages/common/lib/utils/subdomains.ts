/**
 * `req.subdomains`: the labels of a host name in front of its registrable
 * domain, by the public suffix list (ICANN and private sections), in the
 * order they are written: `["api", "staging"]` for
 * `api.staging.example.com`, `["a"]` for `a.b.example.co.uk`.
 *
 * The answers are those this package gave with `parse-domain` (8.3, lax
 * validation), with `tldts` for the list lookup. It is a few hundred times
 * faster per call (measured about 1.6 µs against 500 µs on a loaded machine:
 * parse-domain's IP check ran each regular expression in a `node:vm` context
 * with a timeout), and the list costs 360 heap objects against 38,000.
 * parse-domain's own steps come first, ported here: an IP address (bare or in
 * brackets) has none; one trailing dot is dropped; a name over 253 bytes, or
 * with a label that is empty or over 63 bytes, has none; a reserved
 * top-level domain (`localhost`, `local`, `example`, `invalid`, `test`), or
 * one the list does not name, takes everything but its last two labels.
 */
import { loadTldts } from "./lazyDeps";

/** An IPv4 address, as `ip-regex` 5 (MIT) matches one exactly. */
const V4 =
  "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)){3}";
/** One IPv6 group. */
const V6_SEGMENT = "[a-f\\d]{1,4}";
/** The forms of an IPv6 address, as `ip-regex` 5 matches one exactly. */
const V6_ALTERNATIVES = [
  `(?:${V6_SEGMENT}:){7}(?:${V6_SEGMENT}|:)`,
  `(?:${V6_SEGMENT}:){6}(?:${V4}|:${V6_SEGMENT}|:)`,
  `(?:${V6_SEGMENT}:){5}(?::${V4}|(?::${V6_SEGMENT}){1,2}|:)`,
  `(?:${V6_SEGMENT}:){4}(?:(?::${V6_SEGMENT})?:${V4}|(?::${V6_SEGMENT}){1,3}|:)`,
  `(?:${V6_SEGMENT}:){3}(?:(?::${V6_SEGMENT}){0,2}:${V4}|(?::${V6_SEGMENT}){1,4}|:)`,
  `(?:${V6_SEGMENT}:){2}(?:(?::${V6_SEGMENT}){0,3}:${V4}|(?::${V6_SEGMENT}){1,5}|:)`,
  `${V6_SEGMENT}:(?:(?::${V6_SEGMENT}){0,4}:${V4}|(?::${V6_SEGMENT}){1,6}|:)`,
  `(?::(?:(?::${V6_SEGMENT}){0,5}:${V4}|(?::${V6_SEGMENT}){1,7}|:))`,
];
/** The IPv6 address forms as one group. */
const V6 = `(?:${V6_ALTERNATIVES.join("|")})`;
/** `ip-regex`'s exact IPv4 match. */
const IPV4_EXACT = new RegExp(`^${V4}$`);
/** `ip-regex`'s exact IPv6 match (case-insensitive for the hex digits and the zone). */
// eslint-disable-next-line regexp/no-useless-non-capturing-group -- V6 is an alternation: without its group, `^` and `$` would bind to its first and last forms alone
const IPV6_EXACT = new RegExp(`^${V6}(?:%[\\da-z]+)?$`, "i");

/** The top-level domains parse-domain reserves (RFC 2606, RFC 6762). */
const RESERVED_TOP_LEVEL = new Set([
  "localhost",
  "local",
  "example",
  "invalid",
  "test",
]);

/** `tldts.parse` options, fixed: a host name in, the list's private section included, no IP or host checks of its own (made above). */
const TLDTS_OPTIONS = Object.freeze({
  allowPrivateDomains: true,
  detectIp: false,
  extractHostname: false,
  mixedInputs: false,
  validateHostname: false,
});

/** Whether `value` is an IP address as `is-ip` 5 decides (IPv6 first, at most 45 characters; IPv4 at most 15). */
function isIp(value: string): boolean {
  return (
    (value.length <= 45 && IPV6_EXACT.test(value)) ||
    (value.length <= 15 && IPV4_EXACT.test(value))
  );
}

/** The UTF-8 length of `text`, in bytes. */
function utf8Length(text: string): number {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      continue;
    }
    if (code < 0x800) {
      bytes += 1;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        // A surrogate pair: 4 bytes for its 2 units.
        bytes += 2;
        i++;
      } else {
        bytes += 2;
      }
    } else {
      // The rest of the basic plane, and a lone surrogate (written as U+FFFD).
      bytes += 2;
    }
  }
  return bytes;
}

/** The subdomains of `hostname` (see the module's description). */
export function subdomainsOf(hostname: string): string[] {
  if (hostname === "") {
    return [];
  }
  const start = hostname.charCodeAt(0) === 91 /* [ */ ? 1 : 0;
  const end = hostname.endsWith("]") ? hostname.length - 1 : hostname.length;
  if (
    isIp(
      start === 0 && end === hostname.length
        ? hostname
        : hostname.slice(start, end),
    )
  ) {
    return [];
  }
  const canonical = hostname.endsWith(".") ? hostname.slice(0, -1) : hostname;
  if (utf8Length(canonical) > 253) {
    return [];
  }
  const labels = canonical.split(".");
  for (let i = 0; i < labels.length; i++) {
    const length = utf8Length(labels[i]!);
    if (length < 1 || length > 63) {
      return [];
    }
  }
  if (RESERVED_TOP_LEVEL.has(labels[labels.length - 1]!)) {
    return labels.slice(0, -2);
  }
  // The list is matched in lower case, as parse-domain matched it; the
  // labels answered keep the host name's own letter case.
  const parsed = loadTldts().parse(canonical.toLowerCase(), TLDTS_OPTIONS);
  if (!parsed.isIcann && !parsed.isPrivate) {
    // Not on the list.
    return labels.slice(0, -2);
  }
  if (parsed.domain === null) {
    // The name is itself a public suffix.
    return [];
  }
  let domainLabels = 1;
  for (
    let i = parsed.domain.indexOf(".");
    i !== -1;
    i = parsed.domain.indexOf(".", i + 1)
  ) {
    domainLabels++;
  }
  return labels.slice(0, labels.length - domainLabels);
}
