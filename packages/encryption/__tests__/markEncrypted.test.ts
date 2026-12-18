/**
 * `markEncrypted()`: the operations of an OpenAPI document marked with the
 * extension `encryptedRoute()` writes, so `bun-client generate` gives them
 * `encrypted: true` in the client's manifest. A document the app did not
 * generate from its routes (better-auth's, in @bunnery/auth's tests) is marked
 * the same way.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunRouter } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { generateRoutes } from "@bunnery/client/codegen";
import { describe, expect, it } from "bun:test";
import { encryptedRoute, markEncrypted } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";

/** A document shaped as better-auth's: paths relative to its base path, a parameter in braces, a path-level field. */
function document() {
  const operation = (operationId: string) => ({
    operationId,
    responses: { "200": { description: "OK" } },
  });
  return {
    openapi: "3.1.1",
    info: { title: "auth", version: "1" },
    servers: [{ url: "http://localhost/api/auth" }],
    paths: {
      "/sign-in/email": { post: operation("signInEmail") },
      "/get-session": {
        get: operation("getSession"),
        post: operation("getSessionPost"),
      },
      "/callback/{id}": {
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        get: operation("callback"),
      },
      "/ok": { get: operation("ok") },
    },
  };
}

/** The operations of `doc` that carry the extension, as `"METHOD /path"`. */
function marked(doc: { paths: Record<string, Record<string, unknown>> }) {
  const found: string[] = [];
  for (const [path, item] of Object.entries(doc.paths))
    for (const [method, operation] of Object.entries(item))
      if (
        typeof operation === "object" &&
        operation !== null &&
        "x-bunnery-encryption" in operation
      )
        found.push(`${method.toUpperCase()} ${path}`);
  return found.sort();
}

/** The manifest `bun-client generate` writes for `openapi`, imported as an app does. */
async function manifestOf(
  openapi: object,
): Promise<Record<string, { encrypted?: boolean }>> {
  const { code } = generateRoutes(openapi as Record<string, unknown>);
  const folder = mkdtempSync(join(tmpdir(), "bunnery-mark-encrypted-"));
  try {
    const file = join(folder, "api.gen.ts");
    await Bun.write(file, code);
    const { manifest } = (await import(file)) as {
      manifest: Record<string, { encrypted?: boolean }>;
    };
    return manifest;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe("markEncrypted()", () => {
  it("marks every operation without paths, and leaves the document it was given as it was", () => {
    const input = document();
    const before = structuredClone(input);
    const output = markEncrypted(input);
    expect(marked(output)).toEqual([
      "GET /callback/{id}",
      "GET /get-session",
      "GET /ok",
      "POST /get-session",
      "POST /sign-in/email",
    ]);
    expect(input).toEqual(before);
    expect(marked(input)).toEqual([]);
    // What it does not change is shared, and the rest is kept.
    expect(output.info).toBe(input.info);
    expect(output.paths["/callback/{id}"].parameters).toBe(
      input.paths["/callback/{id}"].parameters,
    );
    expect(output.paths["/sign-in/email"].post.operationId).toBe("signInEmail");
  });

  it("writes what encryptedRoute() documents on the routes it covers", () => {
    const decryptor = createDecryptor({ keys: pair().privateKey });
    const router = new BunRouter();
    router.post("/pay", encryptedRoute(decryptor), (_req, res) => {
      res.json({ ok: true });
    });
    const { document: generated } = generateOpenApi(router, {
      title: "shop",
      version: "1",
    });
    const fromRoute = (
      generated.paths as Record<string, Record<string, Record<string, unknown>>>
    )["/pay"]!.post!["x-bunnery-encryption"];
    expect(fromRoute).toBeDefined();
    const output = markEncrypted(document(), { paths: ["/ok"] });
    expect(output.paths["/ok"].get).toHaveProperty(
      "x-bunnery-encryption",
      fromRoute,
    );
  });

  it("with paths: every operation of a path, or one operation by its method", () => {
    const output = markEncrypted(document(), {
      paths: ["/sign-in/email", "post /get-session", "GET /callback/{id}"],
    });
    expect(marked(output)).toEqual([
      "GET /callback/{id}",
      "POST /get-session",
      "POST /sign-in/email",
    ]);
    // A path named whole and by one method is marked whole.
    expect(
      marked(
        markEncrypted(document(), {
          paths: ["POST /get-session", "/get-session"],
        }),
      ),
    ).toEqual(["GET /get-session", "POST /get-session"]);
  });

  it("refuses what would leave a route in plain text: a path or an operation the document does not have", () => {
    const doc = document();
    expect(() =>
      markEncrypted(doc, { paths: ["/api/auth/sign-in/email"] }),
    ).toThrow(
      new TypeError(
        'paths has "/api/auth/sign-in/email", but the document has no path "/api/auth/sign-in/email"',
      ),
    );
    expect(() => markEncrypted(doc, { paths: ["GET /sign-in/email"] })).toThrow(
      new TypeError(
        'paths has "GET /sign-in/email", but the document has no GET operation at "/sign-in/email"',
      ),
    );
    expect(() =>
      markEncrypted(doc, { paths: ["PARAMETERS /callback/{id}"] }),
    ).toThrow(/no PARAMETERS operation/);
    expect(() => markEncrypted(doc, { paths: [] })).toThrow(
      /paths must list the paths or operations to mark/,
    );
    expect(() =>
      markEncrypted(doc, { paths: [42 as unknown as string] }),
    ).toThrow(new TypeError("paths must be strings"));
    expect(() => markEncrypted({} as { paths?: unknown })).toThrow(
      new TypeError("markEncrypted() takes an OpenAPI document with paths"),
    );
    // Nothing was changed by a refusal.
    expect(marked(doc)).toEqual([]);
  });

  it("reaches bun-client generate's manifest as encrypted: true, on the marked routes only", async () => {
    const manifest = await manifestOf(
      markEncrypted(document(), {
        paths: ["/sign-in/email", "GET /callback/{id}"],
      }),
    );
    expect(manifest["POST /sign-in/email"]?.encrypted).toBe(true);
    expect(manifest["GET /callback/:id"]?.encrypted).toBe(true);
    expect(manifest["GET /get-session"]?.encrypted).toBeUndefined();
    expect(manifest["GET /ok"]?.encrypted).toBeUndefined();

    // Negative control: the same document, unmarked, encrypts nothing.
    const plain = await manifestOf(document());
    expect(plain["POST /sign-in/email"]).toBeDefined();
    expect(plain["POST /sign-in/email"]?.encrypted).toBeUndefined();
  });
});
