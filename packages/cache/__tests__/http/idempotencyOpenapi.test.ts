/**
 * What a generated OpenAPI document says about the routes `idempotency()`
 * covers: the key's header parameter, the 400, 409 and 422 problems, and
 * `x-bunnery-idempotency`, which `bun-client generate` reads. Only the
 * operations whose method it honours a key on are marked.
 */
import { describe, expect, it } from "bun:test";
import { BunRouter } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { createCache, memoryDriver } from "../../lib";
import { idempotency } from "../../lib/http";

/** One operation of `document`. */
function op(
  document: Record<string, unknown>,
  path: string,
  method: string,
): Record<string, unknown> {
  const paths = document.paths as Record<string, Record<string, unknown>>;
  return paths[path]![method] as Record<string, unknown>;
}

/** A router with `/orders` (GET and POST) behind `idempotency(options)`, mounted with `use()`. */
function documented(
  options: Partial<Parameters<typeof idempotency>[1]> = {},
  route = false,
) {
  const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
  const middleware = idempotency(cache, { scope: "global", ...options });
  const router = new BunRouter();
  if (route) {
    router.post("/orders", middleware, (_req, res) => {
      res.status(201).json({});
    });
  } else {
    router.use(middleware);
    router.post("/orders", (_req, res) => {
      res.status(201).json({});
    });
  }
  router.get("/orders", (_req, res) => {
    res.json([]);
  });
  return generateOpenApi(router, { title: "T", version: "1" })
    .document as Record<string, unknown>;
}

describe("idempotency() in a generated OpenAPI document", () => {
  it("marks a POST behind it: the header, the problems and the extension", () => {
    const document = documented();
    const post = op(document, "/orders", "post");
    expect(post["x-bunnery-idempotency"]).toEqual({
      header: "Idempotency-Key",
      required: false,
      methods: ["POST", "PATCH"],
    });
    expect(post.parameters).toContainEqual(
      expect.objectContaining({
        name: "Idempotency-Key",
        in: "header",
        required: false,
      }),
    );
    const responses = post.responses as Record<string, Record<string, unknown>>;
    expect(Object.keys(responses)).toEqual(
      expect.arrayContaining(["400", "409", "422"]),
    );
    const codeOf = (status: string) =>
      (
        (responses[status]!.content as Record<string, { schema: unknown }>)[
          "application/problem+json"
        ]!.schema as { properties: { code: { enum: string[] } } }
      ).properties.code.enum;
    expect(codeOf("400")).toEqual(["idempotency-key-invalid"]);
    expect(codeOf("409")).toEqual([
      "idempotency-key-in-flight",
      "idempotency-response-unreplayable",
    ]);
    expect(codeOf("422")).toEqual(["idempotency-key-reused"]);
  });

  it("leaves a GET it covers but never keys alone", () => {
    const get = op(documented(), "/orders", "get");
    expect(get).not.toHaveProperty("x-bunnery-idempotency");
    expect(get.parameters ?? []).toEqual([]);
    expect(Object.keys(get.responses as object)).not.toContain("409");
  });

  it("a required key is a required header, and 400 lists the missing key", () => {
    const post = op(
      documented({ required: true, header: "X-Request-Key" }, true),
      "/orders",
      "post",
    );
    expect(post.parameters).toContainEqual(
      expect.objectContaining({
        name: "X-Request-Key",
        in: "header",
        required: true,
      }),
    );
    const bad = (post.responses as Record<string, Record<string, unknown>>)[
      "400"
    ]!;
    expect(JSON.stringify(bad)).toContain("idempotency-key-missing");
  });

  it("with the key option, no header is documented: none is read", () => {
    const post = op(
      documented({ key: (req) => req.headersObj.get("x-order") ?? undefined }),
      "/orders",
      "post",
    );
    expect(post).not.toHaveProperty("x-bunnery-idempotency");
    expect(JSON.stringify(post)).not.toContain("idempotency-key");
    // The control: the same router with the header documents it.
    expect(JSON.stringify(op(documented(), "/orders", "post"))).toContain(
      "idempotency-key",
    );
  });

  it("the control: a route without it has none of this", () => {
    const router = new BunRouter();
    router.post("/orders", (_req, res) => {
      res.status(201).json({});
    });
    const post = op(
      generateOpenApi(router, { title: "T", version: "1" }).document as Record<
        string,
        unknown
      >,
      "/orders",
      "post",
    );
    expect(post).not.toHaveProperty("x-bunnery-idempotency");
    expect(Object.keys(post.responses as object)).not.toContain("422");
  });
});
