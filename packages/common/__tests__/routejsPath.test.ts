/**
 * `RouteClass` compiles paths and hosts in `@routejs/router`'s syntax exactly
 * as that package did, now that @bunnery/common carries the compilers itself:
 * the same regular expressions (source and flags), parameter keys, path
 * builder output, errors and `match()` results, for 600 paths, prefixes and
 * hosts recorded from `@routejs/router` 3.0.3
 * (`fixtures/routejs-vectors.json`: hand-picked forms and seeded random ones,
 * malformed ones included).
 *
 * The negative control runs the same comparison on a compiler with one rule
 * changed (an optional segment no longer takes its `/` with it), and it must
 * find differences.
 */
import { describe, expect, it } from "bun:test";
import { Route } from "../lib/utils/route";
import vectors from "./fixtures/routejs-vectors.json";

/** One recorded case. */
interface Vector {
  kind: string;
  source: string;
  caseSensitive: boolean;
  error?: string;
  regex?: string;
  flags?: string;
  params?: (string | number)[];
  hostRegex?: string;
  hostFlags?: string;
  subdomains?: (string | number)[];
  builds?: unknown[];
  matches?: unknown[];
}

/** What `make` produces for `vector`, in the recorded shape. */
function observe(
  vector: Vector,
  make: (options: ConstructorParameters<typeof Route>[0]) => Route,
): Vector {
  const options: ConstructorParameters<typeof Route>[0] = {
    callbacks: [],
    caseSensitive: vector.caseSensitive,
    method: "GET",
  };
  if (vector.kind === "path") {
    options.path = vector.source;
  } else if (vector.kind === "group") {
    options.group = vector.source;
  } else {
    options.host = vector.source;
    options.path = "/a";
  }
  const base = {
    kind: vector.kind,
    source: vector.source,
    caseSensitive: vector.caseSensitive,
  };
  let route: Route;
  try {
    route = make(options);
  } catch (error) {
    return { ...base, error: (error as Error).message };
  }
  const builds = vectors.buildParams.map((params) => {
    try {
      return route.compilePathRegexpToPath?.(params);
    } catch (error) {
      return { error: (error as Error).message };
    }
  });
  const matches: unknown[] = [];
  const paths = vector.kind === "host" ? ["/a"] : vectors.requestPaths;
  const hosts = vector.kind === "host" ? vectors.requestHosts : [""];
  for (const path of paths) {
    for (const host of hosts) {
      try {
        const matched = route.match({ host, method: "get", path });
        matches.push(
          matched === false
            ? false
            : { params: matched.params, subdomains: matched.subdomains },
        );
      } catch (error) {
        matches.push({ error: (error as Error).message });
      }
    }
  }
  return {
    ...base,
    regex: route.pathRegexp?.source,
    flags: route.pathRegexp?.flags,
    params: route.params,
    hostRegex: route.hostRegexp?.source,
    hostFlags: route.hostRegexp?.flags,
    subdomains: route.subdomains,
    builds,
    matches,
  };
}

/** The cases `make` gets wrong. */
function mismatches(
  make: (options: ConstructorParameters<typeof Route>[0]) => Route,
): string[] {
  const wrong: string[] = [];
  for (const vector of vectors.cases as Vector[]) {
    // Through JSON, as the recorded side was: `undefined` fields drop out.
    const seen: unknown = JSON.parse(JSON.stringify(observe(vector, make)));
    if (!Bun.deepEquals(seen, vector)) {
      wrong.push(`${vector.kind} ${JSON.stringify(vector.source)}`);
    }
  }
  return wrong;
}

describe("RouteClass compiles routejs syntax as @routejs/router 3.0.3 did", () => {
  it("covers the forms that matter", () => {
    const cases = vectors.cases as Vector[];
    expect(cases).toHaveLength(600);
    expect(cases.filter((each) => each.error).length).toBeGreaterThan(100);
    expect(
      cases.filter((each) =>
        each.matches?.some(
          (match) =>
            typeof match === "object" &&
            match !== null &&
            Object.keys((match as { params?: object }).params ?? {}).length > 0,
        ),
      ).length,
    ).toBeGreaterThan(20);
    for (const kind of ["path", "group", "host"]) {
      expect(cases.some((each) => each.kind === kind)).toBe(true);
    }
  });

  it("matches every recorded case", () => {
    expect(mismatches((options) => new Route(options))).toEqual([]);
  });

  it("negative control: a compiler with one rule changed is caught", () => {
    const changed = mismatches((options) => {
      const route = new Route(options);
      // An optional segment that no longer takes its `/` with it.
      route.pathRegexp = new RegExp(
        route.pathRegexp.source.replaceAll("(?:\\/(", "\\/(?:("),
        route.pathRegexp.flags,
      );
      return route;
    });
    expect(changed.length).toBeGreaterThan(0);
  });
});
