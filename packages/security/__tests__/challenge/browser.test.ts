/**
 * Answering a challenge from a browser (`./challenge/browser`): the Web
 * Crypto solver answers what `powChallenge`'s verify accepts (and the same
 * as the synchronous solver), the challenge problem is recognised and
 * answered against the real flow, and the entry imports nothing at run time.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "bun:test";
import {
  answerChallenge,
  ChallengeAnswerError,
  isChallengeProblem,
  powAnswer,
  solvePow,
} from "../../lib/challenge/browser/index";
import type {
  ChallengeProblem,
  PowChallengeData,
} from "../../lib/challenge/browser/index";
import { challenges } from "../../lib/challenge/flow";
import { powChallenge, solvePowChallenge } from "../../lib/challenge/pow";
import type { ChallengeContext } from "../../lib/challenge/types";
import type { Decision } from "../../lib/engine/decision";
import { requestFacts } from "../../lib/engine/facts";
import { PACKAGE_ROOT, runtimeImports } from "../importGraph";

const POW_SECRET = "browser-pow-secret-0123456789-0123456789";
const CLEARANCE_SECRET = "browser-clearance-secret-0123456789-abc";
const PEER = "203.0.113.10";
const CONTEXT: ChallengeContext = {
  client: PEER,
  risk: 0,
  hostname: "app.test",
};

/** A challenged decision. */
const CHALLENGED: Decision = {
  action: "challenge",
  status: 403,
  code: "challenge_required",
  hits: [],
  tags: [],
  risk: 0,
  subject: { ip: PEER },
};

/** A small proof of work, so solving it in the test is quick. */
function provider() {
  return powChallenge({ secret: POW_SECRET, maxNumber: 2000 });
}

/** A challenge's data. */
async function issue(pow = provider()): Promise<PowChallengeData> {
  return (await pow.issue(CONTEXT)).data as PowChallengeData;
}

/** A posted body's text. */
function bodyOf(init: RequestInit | undefined): string {
  return typeof init?.body === "string" ? init.body : "";
}

/** The number an answer carries. */
function numberOf(answer: string): number {
  return (
    JSON.parse(Buffer.from(answer, "base64").toString("utf8")) as {
      number: number;
    }
  ).number;
}

describe("solvePow", () => {
  it("answers what powChallenge verifies, the same as the synchronous solver", async () => {
    const pow = provider();
    const data = await issue(pow);
    const answer = await solvePow(data);
    expect(answer).toBeString();
    expect(answer).toBe(solvePowChallenge(data));
    expect(await pow.verify(answer!, CONTEXT)).toEqual({ ok: true });
  });

  it("negative control: a wrong number, and a tampered challenge, are refused", async () => {
    const pow = provider();
    const data = await issue(pow);
    const right = numberOf((await solvePow(data))!);
    const wrong = powAnswer(data, right + 1);
    expect((await pow.verify(wrong, CONTEXT)).ok).toBe(false);
    const other = await issue(pow);
    const forged = powAnswer({ ...other, signature: data.signature }, right);
    expect((await pow.verify(forged, CONTEXT)).ok).toBe(false);
  });

  it("finds a number in any batch, the last one included", async () => {
    const salt = "abc?expires=1&";
    for (const number of [0, 255, 256, 777]) {
      const challenge = new Bun.CryptoHasher("sha256")
        .update(salt + number)
        .digest("hex");
      const data: PowChallengeData = {
        algorithm: "SHA-256",
        challenge,
        maxnumber: number,
        salt,
        signature: "s",
      };
      expect(numberOf((await solvePow(data))!)).toBe(number);
      // One fewer to try: not found.
      if (number > 0)
        expect(await solvePow({ ...data, maxnumber: number - 1 })).toBe(
          undefined,
        );
    }
  });

  it("stops at maxNumber, and when aborted", async () => {
    const data = await issue();
    const number = numberOf((await solvePow(data))!);
    expect(await solvePow(data, { maxNumber: number - 1 })).toBe(undefined);
    const controller = new AbortController();
    controller.abort(new Error("left the page"));
    await expect(solvePow(data, { signal: controller.signal })).rejects.toThrow(
      "left the page",
    );
  });

  it("refuses data that is not a proof of work's", async () => {
    const data = await issue();
    for (const bad of [
      null,
      { ...data, algorithm: "SHA-1" },
      { ...data, challenge: "XYZ" },
      { ...data, maxnumber: -1 },
      { ...data, maxnumber: 1.5 },
      { ...data, salt: 1 },
    ]) {
      await expect(solvePow(bad as PowChallengeData)).rejects.toThrow(
        "not a proof of work's challenge",
      );
    }
  });

  it("encodes as Node's Buffer does", () => {
    const data: PowChallengeData = {
      algorithm: "SHA-256",
      challenge: "c".repeat(64),
      maxnumber: 1,
      salt: "é?expires=1&",
      signature: "s",
    };
    expect(powAnswer(data, 1)).toBe(
      Buffer.from(
        JSON.stringify({
          algorithm: data.algorithm,
          challenge: data.challenge,
          number: 1,
          salt: data.salt,
          signature: data.signature,
        }),
      ).toString("base64"),
    );
  });
});

describe("answerChallenge", () => {
  /** The flow, its challenge problem for an API request, and a fetch that routes to its answer endpoint. */
  async function flowProblem(
    tamper: (answer: string) => string = (answer) => answer,
  ) {
    const flow = challenges({ provider: provider(), secret: CLEARANCE_SECRET });
    const request = new Request("http://app.test/api/login", {
      method: "POST",
      headers: { accept: "application/json" },
    });
    const response = await flow.respond(
      CHALLENGED,
      request,
      requestFacts(request, { peer: PEER }),
    );
    const problem: unknown = await response.json();
    const posted: { url: string; init: RequestInit }[] = [];
    const fetch = async (url: string, init: RequestInit) => {
      posted.push({ url, init });
      const body = JSON.parse(init.body as string) as { answer: string };
      const answer = new Request(url, {
        ...init,
        body: JSON.stringify({ answer: tamper(body.answer) }),
      });
      const result = await flow.answer(
        answer,
        requestFacts(answer, { peer: PEER }),
      );
      return result.response;
    };
    return { problem, fetch, posted };
  }

  it("recognises the flow's problem, and only it", async () => {
    const { problem } = await flowProblem();
    expect(isChallengeProblem(problem)).toBe(true);
    for (const other of [
      null,
      "challenge_required",
      { ...(problem as object), status: 401 },
      { ...(problem as object), code: "session_locked" },
      { ...(problem as object), challenge: null },
      { ...(problem as object), challenge: { provider: "pow" } },
    ]) {
      expect(isChallengeProblem(other)).toBe(false);
    }
  });

  it("solves it, posts { answer } as JSON to its path, and returns the clearance", async () => {
    const { problem, fetch, posted } = await flowProblem();
    if (!isChallengeProblem(problem)) throw new Error("not the problem");
    const cleared = await answerChallenge(problem, {
      fetch,
      baseUrl: "http://app.test",
    });
    expect(cleared.header).toBe("x-security-clearance");
    expect(cleared.clearance.length).toBeGreaterThan(20);
    expect(Number.isNaN(Date.parse(cleared.expiresAt))).toBe(false);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toBe("http://app.test/__bun-security/challenge");
    expect(posted[0]?.init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
    });
    expect(Object.keys(JSON.parse(bodyOf(posted[0]?.init)))).toEqual([
      "answer",
    ]);
  });

  it("negative control: a wrong answer is refused with the new problem to answer", async () => {
    const { problem, fetch } = await flowProblem((answer) => {
      const data = JSON.parse(Buffer.from(answer, "base64").toString()) as {
        number: number;
      };
      return powAnswer(
        JSON.parse(
          Buffer.from(answer, "base64").toString(),
        ) as PowChallengeData,
        data.number + 1,
      );
    });
    const refused = await answerChallenge(problem as ChallengeProblem, {
      fetch,
      baseUrl: "http://app.test",
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ChallengeAnswerError);
    const error = refused as ChallengeAnswerError;
    expect(error.status).toBe(403);
    expect(error.problem?.code).toBe("challenge_failed");
    expect(isChallengeProblem(error.problem)).toBe(true);
  });

  it("leaves a hosted CAPTCHA to its widget, without posting anything", async () => {
    let posts = 0;
    const captcha: ChallengeProblem = {
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      code: "challenge_required",
      challenge: {
        provider: "turnstile",
        field: "cf-turnstile-response",
        path: "/__bun-security/challenge",
        data: null,
      },
    };
    await expect(
      answerChallenge(captcha, {
        fetch: async () => {
          posts++;
          return new Response();
        },
      }),
    ).rejects.toThrow(
      'the "turnstile" challenge is answered with its own widget',
    );
    expect(posts).toBe(0);
  });

  it("an answer endpoint that returns no clearance is an error", async () => {
    const { problem } = await flowProblem();
    await expect(
      answerChallenge(problem as ChallengeProblem, {
        fetch: async () => Response.json({ ok: true }),
      }),
    ).rejects.toThrow("did not return a clearance");
  });
});

describe("./challenge/browser's import graph", () => {
  const ENTRY = join(PACKAGE_ROOT, "lib/challenge/browser/index.ts");

  it("imports nothing at run time outside itself: no node:*, no bun, no package, no server module", () => {
    const { found, files } = runtimeImports(ENTRY);
    expect(found).toEqual([]);
    expect(
      files.filter((file) => !file.startsWith("lib/challenge/browser/")),
    ).toEqual([]);
    // Every widget is walked, so a server import planted in any is found.
    for (const module of [
      "pow",
      "captchaProblem",
      "loader",
      "captcha",
      "turnstile",
      "hcaptcha",
      "recaptcha",
      "powWidget",
      "dom",
    ]) {
      expect(files).toContain(`lib/challenge/browser/${module}.ts`);
    }
  });

  it("negative control: a server import planted in a widget's module is found", () => {
    const { found } = runtimeImports(ENTRY, (file) =>
      file.endsWith("lib/challenge/browser/recaptcha.ts")
        ? `import "../captcha";\n${readFileSync(file, "utf8")}`
        : readFileSync(file, "utf8"),
    );
    expect(found.map(([, specifier]) => specifier)).toContain("node:crypto");
  });

  it("negative control: a planted node:buffer import is found", () => {
    const { found } = runtimeImports(ENTRY, (file) =>
      file === ENTRY
        ? `import { Buffer } from "node:buffer";\n${readFileSync(file, "utf8")}`
        : readFileSync(file, "utf8"),
    );
    expect(found).toEqual([["lib/challenge/browser/index.ts", "node:buffer"]]);
  });

  it("negative control: a planted import of the server's proof of work is walked into", () => {
    const { found, files } = runtimeImports(ENTRY, (file) =>
      file === ENTRY
        ? `import { powChallenge } from "../pow";\n${readFileSync(file, "utf8")}`
        : readFileSync(file, "utf8"),
    );
    expect(files).toContain("lib/challenge/pow.ts");
    expect(found.map(([, specifier]) => specifier)).toContain("node:crypto");
  });
});
