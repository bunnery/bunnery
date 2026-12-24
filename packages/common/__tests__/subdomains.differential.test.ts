/**
 * Differential test: `req.subdomains` (`lib/utils/subdomains.ts`, on tldts)
 * against what it answered with `parse-domain` 8.3.1, a devDependency kept
 * for this file alone. The seed is random per run and printed;
 * `DIFF_SEED=<n>` replays one.
 */
import { describe, expect, it } from "bun:test";
import { parseDomain, ParseResultType, Validation } from "parse-domain";
import { parse as parseTldts } from "tldts";
import { BunRouter } from "../lib/BunRouter";
import { subdomainsOf } from "../lib/utils/subdomains";

const SEED = Number(
  process.env.DIFF_SEED ?? Math.floor(Math.random() * 2 ** 31),
);
// eslint-disable-next-line no-console -- the seed is the reproduction of a failure
console.log(
  `subdomains differential seed: ${SEED} (DIFF_SEED=${SEED} replays it)`,
);

/** Cases: 20,000 by default (parse-domain takes about 150 µs a call), `DIFF_CASES` to change it. */
const CASES = Number(process.env.DIFF_CASES ?? 20_000);

/** mulberry32: a seeded generator with a full 2³² period. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** What `req.subdomains` answered with parse-domain (the code this replaced). */
function withParseDomain(hostname: string): string[] {
  const parsed = parseDomain(hostname, { validation: Validation.Lax });
  if (parsed.type === ParseResultType.Listed) {
    return parsed.subDomains;
  }
  if (
    parsed.type === ParseResultType.NotListed ||
    parsed.type === ParseResultType.Reserved
  ) {
    return parsed.labels.slice(0, -2);
  }
  return [];
}

const LABELS = [
  "api",
  "www",
  "a",
  "staging",
  "example",
  "co",
  "uk",
  "com",
  "github",
  "io",
  "herokuapp",
  "s3",
  "amazonaws",
  "blogspot",
  "localhost",
  "local",
  "internal",
  "test",
  "invalid",
  "kawasaki",
  "jp",
  "city",
  "ck",
  "ng",
  "vercel",
  "app",
  "pages",
  "dev",
  "xn--80ak6aa92e",
  "1",
  "127",
  "0",
  "255",
  "a_b",
  "-x",
  "x-",
  "UPPER",
  "Co",
  "UK",
  "COM",
  "nip",
  "foo",
  "bar",
  "gov",
  "ac",
  "org",
  "net",
  "*",
  "é",
  "日本",
  "onion",
  "arpa",
  "in-addr",
  "10",
  "user",
  "cloudfront",
  "web",
  "appspot",
  "netlify",
  "compute",
  "us-east-1",
  "elb",
  "fly",
  "workers",
  "azurewebsites",
  "uk.com",
  "co.uk",
  "kawasaki.jp",
  "github.io",
  "x".repeat(63),
  "x".repeat(64),
  "é".repeat(32),
];
const ENDS = ["", "", "", "", ".", ".."];
const FIXED = [
  "",
  ".",
  "..",
  "a..b.com",
  ".a.com",
  "a.com..",
  "a.com.",
  "::1",
  "[::1]",
  "[::1",
  "::1]",
  "1.2.3.4",
  "[1.2.3.4]",
  "1.2.3",
  "01.2.3.4",
  "1.2.3.4.5",
  "256.1.1.1",
  "::ffff:1.2.3.4",
  "fe80::1%eth0",
  "localhost",
  "a.localhost",
  "x.y.z.example.com",
  "example.com",
  "www.example.co.uk",
  `${"a".repeat(64)}.com`,
  `${"a.".repeat(126)}com`,
  `${"a.".repeat(125)}com`,
  "a b.com",
  "a/b.com",
  "api.staging.example.com",
  "co.uk",
  "a.co.uk",
  "a.b.co.uk",
  "com.ck",
  "com.ck.",
  "www.ck",
  "a.www.ck",
  "a.b.ck",
  "a.city.kawasaki.jp",
  "city.kawasaki.jp",
  "my-app.herokuapp.com",
  "x.my-app.herokuapp.com",
  "A.B.CO.UK",
  "a.b.example",
  "a.b.test.",
  "192.168.0.1.nip.io",
  "www.bbc.co.uk",
  "shop.example.ng",
  "a.b.c.d",
  "foo.localhost",
  "a.b.local",
  "x.y.internal",
  "a.github.io",
  "b.a.github.io",
  "a.s3.amazonaws.com",
  "a.b.blogspot.com",
  "xn--80ak6aa92e.com",
  "a.b.c.example.test",
  "a.example",
  "a.b.invalid",
  "UPPER.Example.COM",
  "a_b.example.com",
  "a.b.c.kawasaki.jp",
  "a.vercel.app",
  "a.b.pages.dev",
  "example.com.",
  "a.b.example.com.",
];

/** The public suffix parse-domain used for `hostname`, lower case (`""`: none). */
function parseDomainSuffix(hostname: string): string {
  const parsed = parseDomain(hostname, { validation: Validation.Lax });
  return parsed.type === ParseResultType.Listed
    ? parsed.topLevelDomains.join(".").toLowerCase()
    : "";
}

/** The public suffix tldts finds for `name` (`""`: the list does not name it). */
function tldtsSuffix(name: string): string {
  const parsed = parseTldts(name.toLowerCase(), {
    allowPrivateDomains: true,
    detectIp: false,
    extractHostname: false,
    validateHostname: false,
  });
  return parsed.isIcann || parsed.isPrivate ? (parsed.publicSuffix ?? "") : "";
}

/** How `impl` differs from parse-domain on `hosts`: the differences the suffix list explains, by kind, and every other one. */
function compare(hosts: Iterable<string>, impl: (host: string) => string[]) {
  const explained = { notARule: 0, newerList: 0 };
  const unexplained: unknown[] = [];
  const examples: string[] = [];
  for (const host of hosts) {
    const want = withParseDomain(host);
    const got = impl(host);
    if (JSON.stringify(want) === JSON.stringify(got)) {
      continue;
    }
    const canonical = host.endsWith(".") ? host.slice(0, -1) : host;
    const theirs = parseDomainSuffix(host);
    const ours = tldtsSuffix(canonical);
    if (theirs === ours) {
      unexplained.push({ host, parseDomain: want, ours: got, suffix: ours });
      continue;
    }
    if (examples.length < 5) {
      examples.push(
        `${host}: parse-domain ${theirs || "(none)"}, tldts ${ours || "(none)"}`,
      );
    }
    // parse-domain counts any path through its trie as a suffix, rule or
    // not (`amazonaws.com`, a step towards `s3.amazonaws.com`); otherwise
    // the list tldts carries is newer than parse-domain's copy.
    if (theirs !== "" && tldtsSuffix(theirs) !== theirs) {
      explained.notARule++;
    } else {
      explained.newerList++;
    }
  }
  return { explained, unexplained, examples };
}

/** The edge cases and `CASES` random host names, from `SEED`. */
function hostsToTry(): Set<string> {
  const next = random(SEED);
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(next() * list.length)]!;
  const hosts = new Set(FIXED);
  while (hosts.size < CASES + FIXED.length) {
    const length = 1 + Math.floor(next() * 6);
    const labels: string[] = [];
    for (let i = 0; i < length; i++) {
      labels.push(pick(LABELS));
    }
    hosts.add(labels.join(".") + pick(ENDS));
  }
  return hosts;
}

describe("req.subdomains answers as it did with parse-domain", () => {
  it("on the edge cases and on random host names, but where the suffix list differs", () => {
    const hosts = hostsToTry();
    const { explained, unexplained, examples } = compare(hosts, subdomainsOf);
    // eslint-disable-next-line no-console -- the differences the suffix list explains, for the record
    console.log(
      `subdomains: ${hosts.size} hosts, ${explained.notARule} differ where parse-domain took a non-rule for a suffix, ${explained.newerList} where tldts' list is newer`,
      examples,
    );
    expect(unexplained.slice(0, 10)).toEqual([]);
    expect(unexplained).toHaveLength(0);
    // The list explains a few in a thousand at most.
    expect(explained.notARule + explained.newerList).toBeLessThan(
      hosts.size / 200,
    );
  }, 120_000);

  it("on IP-shaped hosts: addresses are recognised as parse-domain's is-ip recognises them", () => {
    const next = random(SEED + 1);
    const pick = <T>(list: readonly T[]) =>
      list[Math.floor(next() * list.length)]!;
    const octet = () =>
      pick([
        "0",
        "1",
        "9",
        "10",
        "99",
        "100",
        "199",
        "200",
        "249",
        "250",
        "255",
        "256",
        "300",
        "01",
        "001",
        "a",
      ]);
    const group = () =>
      pick([
        "0",
        "1",
        "a",
        "F",
        "ff",
        "fFfF",
        "1234",
        "abcd",
        "12345",
        "g",
        "",
        "0000",
      ]);
    const hosts = new Set<string>();
    while (hosts.size < 20_000) {
      let host: string;
      if (next() < 0.4) {
        const count = pick([3, 4, 4, 4, 5]);
        host = Array.from({ length: count }, octet).join(".");
      } else {
        const count = 1 + Math.floor(next() * 9);
        const groups = Array.from({ length: count }, group);
        if (next() < 0.5) {
          groups.splice(Math.floor(next() * (count + 1)), 0, "");
        }
        if (next() < 0.2) {
          groups.push(`${octet()}.${octet()}.${octet()}.${octet()}`);
        }
        host = groups.join(":");
        if (next() < 0.15) {
          host += pick(["%eth0", "%1", "%", "%a.b", "%Z9"]);
        }
      }
      if (next() < 0.2) {
        host = pick([`[${host}]`, `[${host}`, `${host}]`]);
      }
      if (next() < 0.1) {
        host += pick([".com", ".", ".x.example.com"]);
      }
      hosts.add(host);
    }
    const { unexplained } = compare(hosts, subdomainsOf);
    expect(unexplained.slice(0, 10)).toEqual([]);
    expect(unexplained).toHaveLength(0);
  }, 120_000);

  it("the harness catches a difference the list does not explain (negative control)", () => {
    // tldts alone, without parse-domain's rules for IPs, empty and long
    // labels, reserved and unlisted top-level domains.
    const tldtsAlone = (host: string) => {
      const sub = parseTldts(host, { allowPrivateDomains: true }).subdomain;
      return sub ? sub.split(".") : [];
    };
    expect(compare(FIXED, tldtsAlone).unexplained.length).toBeGreaterThan(0);
    expect(compare(FIXED, subdomainsOf).unexplained).toHaveLength(0);
  });

  it("a request's subdomains", async () => {
    const router = new BunRouter();
    router.get("/", (req, res) => res.json(req.subdomains));
    const of = async (host: string) =>
      (await router.fetch(`http://${host}/`)).json() as Promise<string[]>;
    expect(await of("api.staging.example.com")).toEqual(["api", "staging"]);
    expect(await of("a.b.example.co.uk")).toEqual(["a", "b"]);
    expect(await of("shop.example.co.uk")).toEqual(["shop"]);
    expect(await of("example.com")).toEqual([]);
    expect(await of("127.0.0.1")).toEqual([]);
    expect(await of("[::1]")).toEqual([]);
    expect(await of("tenant.localhost")).toEqual([]);
    expect(await of("x.tenant.localhost")).toEqual(["x"]);
    expect(await of("me.github.io")).toEqual([]);
    expect(await of("a.b..example.com")).toEqual([]);
  });
});
