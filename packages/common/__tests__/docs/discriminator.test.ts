import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { BunRouter } from "../../lib/BunRouter";
import { validate } from "../../lib/BunValidate";
import { generateOpenApi } from "../../lib/docs";
import { discriminatorFor } from "../../lib/docs/discriminator";
import { variants } from "../../lib/responseBodies";
import { returns } from "../../lib/returnValues";

/**
 * The OpenAPI `discriminator` of a tagged union: on every request and
 * response body, and every named component, whose `oneOf` or `anyOf`
 * members all carry one required `const` string property of the same name
 * with distinct values. A `mapping` names each member written as a `$ref`.
 * The negative controls are unions that do not qualify, which get none.
 */

const UserView = z.object({ kind: z.literal("user"), id: z.string() });
const TeamView = z.object({ kind: z.literal("team"), name: z.string() });
const NamedTeam = TeamView.meta({ id: "DiscriminatorTeam" });

/** The document of a router with one route, `POST /x`, registered by `register`. */
function documentOf(register: (router: BunRouter) => void) {
  const router = new BunRouter();
  register(router);
  return generateOpenApi(router, { title: "t", version: "1" }).document;
}

/** `POST /x`'s response schema for `status` (`application/json`). */
function responseSchema(
  document: ReturnType<typeof documentOf>,
  status: string,
): Record<string, unknown> {
  const paths = document.paths as Record<
    string,
    {
      post: {
        responses: Record<
          string,
          { content: Record<string, { schema: Record<string, unknown> }> }
        >;
      };
    }
  >;
  return paths["/x"]!.post.responses[status]!.content["application/json"]!
    .schema;
}

/** The `discriminator` of `POST /x`'s `status` response, or `undefined`. */
function discriminatorAt(
  register: (router: BunRouter) => void,
  status = "200",
): unknown {
  return responseSchema(documentOf(register), status).discriminator;
}

describe("the OpenAPI discriminator", () => {
  it("on a z.discriminatedUnion() response (oneOf), inline members need no mapping", () => {
    expect(
      discriminatorAt((r) => {
        r.post(
          "/x",
          returns(
            { 200: z.discriminatedUnion("kind", [UserView, TeamView]) },
            () => undefined,
          ),
        );
      }),
    ).toEqual({ propertyName: "kind" });
  });

  it("on a plain z.union() (anyOf) of tagged members", () => {
    expect(
      discriminatorAt((r) => {
        r.post(
          "/x",
          validate({}, { responses: { 200: z.union([UserView, TeamView]) } }),
          (_req, res) => res.end(),
        );
      }),
    ).toEqual({ propertyName: "kind" });
  });

  it("with a mapping to each member that is a named component", () => {
    const document = documentOf((r) => {
      r.post(
        "/x",
        returns({ 200: z.union([UserView, NamedTeam]) }, () => undefined),
      );
    });
    expect(responseSchema(document, "200").discriminator).toEqual({
      propertyName: "kind",
      mapping: { team: "#/components/schemas/DiscriminatorTeam" },
    });
  });

  it("on a request body", () => {
    const document = documentOf((r) => {
      r.post(
        "/x",
        validate({ body: z.discriminatedUnion("kind", [UserView, TeamView]) }),
        (_req, res) => res.end(),
      );
    });
    const paths = document.paths as Record<
      string,
      {
        post: {
          requestBody: {
            content: Record<string, { schema: Record<string, unknown> }>;
          };
        };
      }
    >;
    expect(
      paths["/x"]!.post.requestBody.content["application/json"]!.schema
        .discriminator,
    ).toEqual({ propertyName: "kind" });
  });

  it("on variants()' oneOf, when each variant's body is tagged", () => {
    expect(
      discriminatorAt((r) => {
        r.post(
          "/x",
          returns(
            {
              200: variants({
                user: { content: { "application/json": UserView } },
                team: { content: { "application/json": TeamView } },
              }),
            },
            () => undefined,
          ),
        );
      }),
    ).toEqual({ propertyName: "kind" });
  });

  it("on a named component that is a tagged union", () => {
    const Named = z
      .discriminatedUnion("kind", [UserView, TeamView])
      .meta({ id: "DiscriminatorView" });
    const document = documentOf((r) => {
      r.post(
        "/x",
        returns({ 200: z.object({ view: Named }) }, () => undefined),
      );
    });
    const schemas = (
      document.components as {
        schemas: Record<string, { discriminator?: unknown }>;
      }
    ).schemas;
    expect(schemas.DiscriminatorView?.discriminator).toEqual({
      propertyName: "kind",
    });
  });

  describe("none where a member does not qualify (negative controls)", () => {
    const cases: Record<string, z.ZodType> = {
      "two members with one tag value": z.union([
        UserView,
        UserView.extend({ extra: z.string() }),
      ]),
      "a member without the tag": z.union([
        UserView,
        z.object({ id: z.string() }),
      ]),
      "a tag that is optional in a member": z.union([
        UserView,
        z.object({ kind: z.literal("team").optional(), name: z.string() }),
      ]),
      "a tag that is not a const string": z.union([
        UserView,
        z.object({ kind: z.string(), name: z.string() }),
      ]),
      "a number tag": z.union([
        z.object({ kind: z.literal(1) }),
        z.object({ kind: z.literal(2) }),
      ]),
      "a member that is not an object": z.union([UserView, z.string()]),
    };
    for (const [name, schema] of Object.entries(cases)) {
      it(name, () => {
        expect(
          discriminatorAt((r) => {
            r.post(
              "/x",
              returns({ 200: schema }, () => undefined),
            );
          }),
        ).toBeUndefined();
      });
    }
  });
});

describe("discriminatorFor", () => {
  it("leaves a schema that has one as it is", () => {
    expect(
      discriminatorFor(
        {
          oneOf: [
            {
              type: "object",
              properties: { kind: { const: "a" } },
              required: ["kind"],
            },
            {
              type: "object",
              properties: { kind: { const: "b" } },
              required: ["kind"],
            },
          ],
          discriminator: { propertyName: "kind" },
        },
        {},
      ),
    ).toBeUndefined();
  });

  it("takes the first required tag of the first member that every member carries", () => {
    const member = (kind: string, type: string) => ({
      type: "object",
      properties: { type: { const: type }, kind: { const: kind } },
      required: ["type", "kind"],
    });
    // "type" repeats a value, so "kind" is the tag.
    expect(
      discriminatorFor(
        { oneOf: [member("a", "same"), member("b", "same")] },
        {},
      ),
    ).toEqual({ propertyName: "kind" });
  });

  it("needs two members", () => {
    expect(
      discriminatorFor(
        {
          oneOf: [
            {
              type: "object",
              properties: { kind: { const: "a" } },
              required: ["kind"],
            },
          ],
        },
        {},
      ),
    ).toBeUndefined();
  });
});
