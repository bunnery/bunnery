import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  checkExcerpts,
  checkLinks,
  codeBlocks,
  compileSnippets,
  docFiles,
  REMOTE_DOCS,
} from "../provider/docsCheck";
import { PACKAGE } from "../provider/referenceCheck";

/**
 * `docs/remote/` stays true by the provider docs' rules: every `ts` block is
 * a verbatim excerpt of the file it names or a snippet that compiles
 * against the package, and every link resolves inside the package (the
 * guides ship in the tarball) or to a path in this repo. The protocol's
 * generated parts are `remote-spec.test.ts`'s.
 */

/** Every code block of the remote guides. */
function allBlocks() {
  return docFiles(REMOTE_DOCS).flatMap((file) =>
    codeBlocks(file, readFileSync(join(PACKAGE, file), "utf8")),
  );
}

/** The guides' snippets: `ts` blocks that are not excerpts. */
function snippets() {
  return allBlocks().filter(
    (block) => block.lang === "ts" && block.excerptOf === undefined,
  );
}

describe("docs/remote", () => {
  it("has the published pages", () => {
    expect(docFiles(REMOTE_DOCS)).toEqual([
      "docs/remote/LIMITATIONS.md",
      "docs/remote/PROTOCOL.md",
      "docs/remote/README.md",
      "docs/remote/executor-guide.md",
      "docs/remote/health.md",
      "docs/remote/transports.md",
      "docs/remote/transports/http-stream.md",
      "docs/remote/transports/http.md",
      "docs/remote/transports/sse.md",
      "docs/remote/transports/tcp.md",
      "docs/remote/transports/udp.md",
      "docs/remote/transports/websocket.md",
    ]);
  });

  it("quotes the examples it names verbatim", () => {
    const excerpts = allBlocks().filter(
      (block) => block.excerptOf !== undefined,
    );
    expect(excerpts.length).toBeGreaterThan(0);
    expect(checkExcerpts(excerpts)).toEqual([]);
  });

  it("has snippets that compile against the package", () => {
    expect(snippets().length).toBeGreaterThanOrEqual(7);
    expect(compileSnippets(allBlocks())).toEqual([]);
  }, 120_000);

  it("has links that resolve", () => {
    for (const file of docFiles(REMOTE_DOCS)) {
      const report = checkLinks(file, undefined, () => false);
      expect(report.broken).toEqual([]);
    }
  });

  it("is linked from the package README", () => {
    const readme = readFileSync(join(PACKAGE, "README.md"), "utf8");
    for (const page of [
      "README",
      "transports",
      "transports/http",
      "transports/http-stream",
      "transports/websocket",
      "transports/tcp",
      "transports/sse",
      "health",
      "executor-guide",
      "PROTOCOL",
      "LIMITATIONS",
    ]) {
      expect(readme).toContain(`](docs/remote/${page}.md`);
    }
  });
});

describe("the remote docs checks themselves (negative controls)", () => {
  it("fails a guide's snippet changed to call an option that does not exist", () => {
    const [block] = snippets().filter((b) =>
      b.code.includes("canaryIntervalMs: 0"),
    );
    expect(block, "the health guide's worker snippet").toBeDefined();
    const broken = {
      ...block!,
      code: block!.code.replace("canaryIntervalMs: 0", "canaryEveryMs: 0"),
    };
    expect(compileSnippets([broken]).join("\n")).toContain("canaryEveryMs");
  }, 120_000);

  it("fails an excerpt of an example changed by one character", () => {
    const [block] = allBlocks().filter(
      (b) => b.excerptOf !== undefined && b.code.includes("port: 0"),
    );
    expect(block, "the executor guide's serveHttp excerpt").toBeDefined();
    const broken = {
      ...block!,
      code: block!.code.replace("port: 0", "port: 1"),
    };
    expect(checkExcerpts([broken])).not.toEqual([]);
  });

  it("fails a link to a heading a guide does not have", () => {
    const report = checkLinks(
      "docs/remote/README.md",
      "[gone](transports/http.md#no-such-heading)\n[out](../../../common/README.md)\n",
      () => false,
    );
    expect(report.broken).toHaveLength(2);
  });
});
