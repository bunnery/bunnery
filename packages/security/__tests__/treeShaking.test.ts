/**
 * Tree shaking: `package.json`'s `sideEffects` is `false`, and that is true
 * of every module: none runs anything at load. Bun's runtime ignores the
 * field, so no other suite can see it being wrong: only a bundle can. Two
 * things are checked:
 *
 * - **the field is true**: no `lib/` module has a statement that runs at
 *   load, read from each file's syntax tree;
 * - **one export weighs one export**: `INTERNAL_RANGES` bundles to under
 *   {@link BOUND} without `ACTION_SEVERITY`, an unrelated module; the
 *   negative control, a copy without the field, keeps it.
 *
 * Bytes are a correctness check here, not a benchmark.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { Glob } from "bun";
import { afterAll, describe, expect, it } from "bun:test";
import ts from "typescript";

const ROOT = resolve(import.meta.dir, "..");

/** The package's manifest, as published. */
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
) as {
  name: string;
  files: string[];
  sideEffects?: unknown;
};

/**
 * The most the one-export app may weigh, minified. Measured 2026-11-16 (Bun
 * 1.4.5-canary.1+862278db7): 186 bytes with the field, 344 without, which
 * keeps every module's top-level `Object.freeze(...)` call.
 */
const BOUND = 2048;

/**
 * Text from `lib/engine/actions.ts` (`ACTION_SEVERITY`), a module the
 * one-export app does not use: present only when the field is missing.
 */
const UNRELATED = "challenge:4";

/** The one-export app. */
const APP = `import { INTERNAL_RANGES } from "${MANIFEST.name}";\nexport const ranges = INTERNAL_RANGES;\n`;

/** Scratch space under `node_modules`, so dependencies resolve from it. */
const WORK = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return appDir(mkdtempSync(join(base, "tree-shaking-")));
})();

afterAll(() => rmSync(WORK, { recursive: true, force: true }));

let apps = 0;

/** Makes `dir` an app's package scope, so an import never self-references the package; returns it. */
function appDir(dir: string): string {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "tree-shaking-app", private: true }),
  );
  return dir;
}

/** A copy of the package as published, with `sideEffects` replaced; returns the app directory beside it. */
function copyPackage(sideEffects: unknown): string {
  const dir = appDir(mkdtempSync(join(WORK, "copy-")));
  const target = join(dir, "node_modules", ...MANIFEST.name.split("/"));
  mkdirSync(target, { recursive: true });
  for (const entry of MANIFEST.files) {
    if (entry !== "dts" && existsSync(join(ROOT, entry))) {
      cpSync(join(ROOT, entry), join(target, entry), { recursive: true });
    }
  }
  const manifest: Record<string, unknown> = { ...MANIFEST, sideEffects };
  if (sideEffects === undefined) delete manifest.sideEffects;
  writeFileSync(join(target, "package.json"), JSON.stringify(manifest));
  return dir;
}

/** Bundles `code`, written in `dir`, minified for `target` (Bun by default). */
async function bundle(
  dir: string,
  code: string,
  target: "bun" | "browser" = "bun",
): Promise<string> {
  const entry = join(dir, `app-${apps++}.ts`);
  writeFileSync(entry, code);
  const result = await Bun.build({
    entrypoints: [entry],
    target,
    format: "esm",
    minify: true,
    throw: false,
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
}

/** Whether `source` has a top-level statement that runs something at load. */
function runsAtLoad(source: string): boolean {
  return ts
    .createSourceFile("m.ts", source, ts.ScriptTarget.Latest)
    .statements.some(
      (statement) =>
        ts.isExpressionStatement(statement) ||
        ts.isIfStatement(statement) ||
        ts.isIterationStatement(statement, false) ||
        ts.isTryStatement(statement),
    );
}

describe("sideEffects", () => {
  it("lists exactly the modules that run at load: the store kit's cross-process worker", async () => {
    const found: string[] = [];
    for await (const file of new Glob("**/*.ts").scan(join(ROOT, "lib"))) {
      if (runsAtLoad(readFileSync(join(ROOT, "lib", file), "utf8"))) {
        found.push(`./lib/${file}`);
      }
    }
    expect(found).toEqual(["./lib/testing/crossprocess-worker.ts"]);
    expect(MANIFEST.sideEffects).toEqual(found);
  });

  it("negative control: the reader sees a statement that runs at load", () => {
    expect(runsAtLoad("start();")).toBe(true);
    expect(runsAtLoad("if (import.meta.main) start();")).toBe(true);
    expect(runsAtLoad("export const a = 1;\nexport function b() {}")).toBe(
      false,
    );
  });
});

describe("one export in a bundle", () => {
  it("weighs that export, not the package, and leaves out an unrelated module", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), APP);
    expect(code).toContain("100.64.0.0/10");
    expect(code).not.toContain(UNRELATED);
    expect(code.length).toBeLessThanOrEqual(BOUND);
  });

  it("negative control: without sideEffects the unrelated module stays", async () => {
    const code = await bundle(copyPackage(undefined), APP);
    expect(code).toContain(UNRELATED);
  });
});

describe("the management API's browser-safe contract (./control/contract, PR-CP2)", () => {
  /** A browser app using one constant of the contract. */
  const CONTRACT_APP = `import { SECURITY_API_PERMISSIONS } from "${MANIFEST.name}/control/contract";\nexport const permissions = SECURITY_API_PERMISSIONS;\n`;
  /**
   * The most the one-export browser app may weigh, minified. Measured
   * 2026-11-17 (Bun 1.4.5-canary.1+862278db7): 251 bytes; 599 with the
   * roles' arrays not marked pure.
   */
  const CONTRACT_BOUND = 1024;

  it("bundles for a browser with one constant, not the module's others", async () => {
    const code = await bundle(
      copyPackage(MANIFEST.sideEffects),
      CONTRACT_APP,
      "browser",
    );
    expect(code).toContain("policy:publish");
    // The roles and the problem codes live in the same module, unused.
    expect(code).not.toContain("approval_closed");
    expect(code).not.toContain("viewer");
    expect(code.length).toBeLessThanOrEqual(CONTRACT_BOUND);
  });

  /** A browser editor checking a rule's regex as the operator types (PR-U5). */
  const REGEX_APP = `import { regexRefusal } from "${MANIFEST.name}/control/contract";\nexport const check = regexRefusal;\n`;
  /** Text only the regex check carries. */
  const REGEX_MARKER = "the engine refused the u flag";
  /**
   * The most the regex app may weigh, minified: the whole checker (its
   * parser and overlap analysis). Measured 2026-11-18 (Bun
   * 1.4.5-canary.1+862278db7): 8,128 bytes.
   */
  const REGEX_BOUND = 10_240;

  it("bundles the regex check alone for a browser, and the constants app without it", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const regex = await bundle(dir, REGEX_APP, "browser");
    expect(regex).toContain(REGEX_MARKER);
    expect(regex).not.toContain("policy:publish");
    expect(regex).not.toContain("approval_closed");
    expect(regex.length).toBeLessThanOrEqual(REGEX_BOUND);
    const constants = await bundle(dir, CONTRACT_APP, "browser");
    expect(constants).not.toContain(REGEX_MARKER);
    expect(constants).not.toContain("{}|/");
  });

  it("the regex module has no effect at load; negative control: one planted there stays without the sideEffects field", async () => {
    // With no sideEffects field at all, nothing of the regex check reaches
    // the constants app: the module does nothing when loaded.
    const bare = copyPackage(undefined);
    expect(await bundle(bare, CONTRACT_APP, "browser")).not.toContain("{}|/");
    // A planted effect is kept without the field, and dropped with it.
    for (const [sideEffects, kept] of [
      [undefined, true],
      [MANIFEST.sideEffects, false],
    ] as const) {
      const dir = copyPackage(sideEffects);
      const regex = join(
        dir,
        "node_modules",
        ...MANIFEST.name.split("/"),
        "lib/rules/regex.ts",
      );
      writeFileSync(
        regex,
        `${readFileSync(regex, "utf8")}\n(globalThis as Record<string, unknown>).plantedRegexEffect = 1;\n`,
      );
      const code = await bundle(dir, CONTRACT_APP, "browser");
      expect([
        sideEffects === undefined,
        code.includes("plantedRegexEffect"),
      ]).toEqual([sideEffects === undefined, kept]);
    }
  });

  it("negative control: without the pure marks, the unused frozen constants stay", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const constants = join(
      dir,
      "node_modules",
      ...MANIFEST.name.split("/"),
      "lib/control/contract/constants.ts",
    );
    writeFileSync(
      constants,
      readFileSync(constants, "utf8").replaceAll("/* @__PURE__ */", ""),
    );
    const code = await bundle(dir, CONTRACT_APP, "browser");
    expect(code).toContain("viewer");
  });
});

describe("answering a challenge from a browser (./challenge/browser)", () => {
  /** A page that only recognises the challenge problem. */
  const CHECK_APP = `import { isChallengeProblem } from "${MANIFEST.name}/challenge/browser";\nexport const check = isChallengeProblem;\n`;
  /** A page that answers it. */
  const ANSWER_APP = `import { answerChallenge } from "${MANIFEST.name}/challenge/browser";\nexport const answer = answerChallenge;\n`;
  /** Text only the solver carries. */
  const SOLVER_MARKER = "not a proof of work's challenge";
  /** Text only answerChallenge carries. */
  const ANSWER_MARKER = "is answered with its own widget";
  /** Text only the server's proof of work carries. */
  const SERVER_MARKER = "oversized answer";
  /**
   * The most the answering page may weigh, minified: the solver, the
   * problem check and the post. Measured 2026-12-23 (Bun 1.5.0): about
   * 2.5 KB.
   */
  const ANSWER_BOUND = 4_096;

  it("bundles for a browser without the server's proof of work, and the check without the solver", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    const answer = await bundle(dir, ANSWER_APP, "browser");
    expect(answer).toContain(ANSWER_MARKER);
    expect(answer).toContain(SOLVER_MARKER);
    expect(answer).toContain("crypto.subtle.digest");
    expect(answer).not.toContain(SERVER_MARKER);
    expect(answer).not.toContain("node:");
    expect(answer.length).toBeLessThanOrEqual(ANSWER_BOUND);
    const check = await bundle(dir, CHECK_APP, "browser");
    expect(check).toContain("challenge_required");
    expect(check).not.toContain(SOLVER_MARKER);
    expect(check).not.toContain(ANSWER_MARKER);
  });

  /** A page that imports the entry and uses none of it. */
  const UNUSED_APP = `import { powAnswer } from "${MANIFEST.name}/challenge/browser";\nexport const nothing = 1;\nif (false) powAnswer;\n`;

  it("has no effect at load; negative control: one planted there stays without the sideEffects field", async () => {
    // With no sideEffects field at all, nothing of the module reaches a
    // page that does not use it: it does nothing when loaded.
    const bare = await bundle(copyPackage(undefined), UNUSED_APP, "browser");
    expect(bare).not.toContain(SOLVER_MARKER);
    expect(bare).not.toContain("challenge_required");
    // A planted effect is kept without the field, and dropped with it.
    for (const [sideEffects, kept] of [
      [undefined, true],
      [MANIFEST.sideEffects, false],
    ] as const) {
      const dir = copyPackage(sideEffects);
      const entry = join(
        dir,
        "node_modules",
        ...MANIFEST.name.split("/"),
        "lib/challenge/browser/index.ts",
      );
      writeFileSync(
        entry,
        `${readFileSync(entry, "utf8")}\n(globalThis as Record<string, unknown>).plantedChallengeEffect = 1;\n`,
      );
      const code = await bundle(dir, UNUSED_APP, "browser");
      expect([
        sideEffects === undefined,
        code.includes("plantedChallengeEffect"),
      ]).toEqual([sideEffects === undefined, kept]);
    }
  });
});

describe("the agent (./agent, PR-CP4)", () => {
  /** A service's app connecting its agent. */
  const AGENT_APP = `import { connectAgent } from "${MANIFEST.name}/agent";\nexport const connect = connectAgent;\n`;
  /** Text only the control plane's code carries. */
  const CONTROL_MARKER = "the control plane never runs unaudited";
  /** Text only the engine's code carries. */
  const ENGINE_MARKER = "ban() takes exactly one of ip, user, apiKey";

  it("bundles connectAgent without the control plane or the engine", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), AGENT_APP);
    expect(code).toContain("bun-security-agent/1");
    expect(code).not.toContain(CONTROL_MARKER);
    expect(code).not.toContain(ENGINE_MARKER);
  });

  it("negative control: the control plane's entry carries its marker", async () => {
    const code = await bundle(
      copyPackage(MANIFEST.sideEffects),
      `import { createSecurityApi } from "${MANIFEST.name}/control";\nexport const api = createSecurityApi;\n`,
    );
    expect(code).toContain(CONTROL_MARKER);
  });
});

describe("the CAPTCHA widgets (./challenge/browser) and their middleware (./client)", () => {
  /** Text only each provider's module carries. */
  const MARKERS = {
    turnstile: "challenges.cloudflare.com",
    hcaptcha: "js.hcaptcha.com",
    recaptcha: "/recaptcha/api.js",
    pow: "self.onmessage",
  } as const;
  /** Text only the script loader carries. */
  const LOADER_MARKER = "bunSecurityCaptchaLoaded";
  /** Text only the server's providers carry. */
  const SERVER_MARKERS = ["oversized answer", "siteverify", "node:"];
  /**
   * The most a one-provider page may weigh, minified: its loader, the
   * script loader and the token slot. Measured 2026-12-24 (Bun 1.5.0):
   * Turnstile 2.8 KB, hCaptcha 2.6 KB, reCAPTCHA (v2 and v3) 3.9 KB, the
   * proof of work 2.8 KB.
   */
  const ONE_PROVIDER_BOUND = 6_144;
  /** The most a page with `renderCaptcha` (every provider) may weigh: measured 7.7 KB. */
  const EVERY_PROVIDER_BOUND = 12_288;
  /** The most a page with `captchaRetry` may weigh: measured 1.3 KB. */
  const RETRY_BOUND = 2_048;

  /** A page that uses one export of `entry`. */
  const app = (name: string, entry = "challenge/browser") =>
    `import { ${name} } from "${MANIFEST.name}/${entry}";\nexport const used = ${name};\n`;

  it("bundles each provider's loader without the others' code or the server's", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    for (const [name, own] of [
      ["turnstileLoader", "turnstile"],
      ["hcaptchaLoader", "hcaptcha"],
      ["recaptchaLoader", "recaptcha"],
      ["executeRecaptcha", "recaptcha"],
      ["powLoader", "pow"],
    ] as const) {
      const code = await bundle(dir, app(name), "browser");
      for (const [provider, marker] of Object.entries(MARKERS)) {
        expect([name, provider, code.includes(marker)]).toEqual([
          name,
          provider,
          provider === own,
        ]);
      }
      for (const marker of SERVER_MARKERS) expect(code).not.toContain(marker);
      expect(code.length).toBeLessThanOrEqual(ONE_PROVIDER_BOUND);
    }
  });

  it("bundles every provider with renderCaptcha and solveCaptchaProblem, and none with answerChallenge", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    for (const name of [
      "renderCaptcha",
      "solveCaptchaProblem",
      "attachCaptcha",
    ]) {
      const code = await bundle(dir, app(name), "browser");
      for (const marker of Object.values(MARKERS))
        expect(code).toContain(marker);
      for (const marker of SERVER_MARKERS) expect(code).not.toContain(marker);
      expect(code.length).toBeLessThanOrEqual(EVERY_PROVIDER_BOUND);
    }
    const answer = await bundle(dir, app("answerChallenge"), "browser");
    expect(answer).not.toContain(LOADER_MARKER);
    for (const marker of Object.values(MARKERS))
      expect(answer).not.toContain(marker);
  });

  it("bundles captchaRetry and captchaToken without any widget or @bunnery/client's code", async () => {
    const dir = copyPackage(MANIFEST.sideEffects);
    for (const name of ["captchaRetry", "captchaToken"]) {
      const code = await bundle(dir, app(name, "client"), "browser");
      expect(code).not.toContain(LOADER_MARKER);
      for (const marker of Object.values(MARKERS))
        expect(code).not.toContain(marker);
      // @bunnery/client's own code: its types are all this entry imports.
      expect(code).not.toContain("fetch failed");
      expect(code.length).toBeLessThanOrEqual(RETRY_BOUND);
    }
    expect(
      await bundle(dir, app("captchaRetry", "client"), "browser"),
    ).toContain("captcha_required");
  });

  it("has no effect at load; negative control: one planted in a provider's module stays without the sideEffects field", async () => {
    for (const [sideEffects, kept] of [
      [undefined, true],
      [MANIFEST.sideEffects, false],
    ] as const) {
      const dir = copyPackage(sideEffects);
      const module = join(
        dir,
        "node_modules",
        ...MANIFEST.name.split("/"),
        "lib/challenge/browser/turnstile.ts",
      );
      writeFileSync(
        module,
        `${readFileSync(module, "utf8")}\n(globalThis as Record<string, unknown>).plantedCaptchaEffect = 1;\n`,
      );
      // A page using another provider: Turnstile's module is not needed.
      const code = await bundle(dir, app("hcaptchaLoader"), "browser");
      expect([
        sideEffects === undefined,
        code.includes("plantedCaptchaEffect"),
      ]).toEqual([sideEffects === undefined, kept]);
      expect(code.includes(MARKERS.turnstile)).toBe(false);
    }
  });
});
