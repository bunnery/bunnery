/**
 * The docs client reads JSON as JSON, never as a type it cannot check: the
 * document is read by narrowing (a JSON answer that is not an object reads
 * as an empty document), and a problem's fields are kept only when they have
 * the problem's shape.
 */
import type { JsonValue } from "@bunnery/contract";
import { describe, expect, it } from "bun:test";
import type { FetchLike } from "../../../../app/docs/api/client";
import { createDocsClient } from "../../../../app/docs/api/client";
import { getDocument } from "../../../../app/docs/api/docs";
import { ApiError } from "../../../../app/docs/api/errors";

/** A client whose every request is answered with `body` (JSON) at `status`. */
function answering(body: string, status = 200) {
  const fetch: FetchLike = async () =>
    new Response(body, {
      status,
      headers: { "content-type": "application/json" },
    });
  return createDocsClient({
    base: "http://docs.test",
    csrfHeader: null,
    fetch,
  });
}

/** The error `promise` rejects with, as an `ApiError`. */
async function rejection(
  promise: Promise<JsonValue | undefined>,
): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("the request did not fail");
}

describe("getDocument", () => {
  it("keeps a document that is a JSON object (the control)", async () => {
    const doc = { openapi: "3.1.0", info: { title: "T", version: "1" } };
    expect(
      await getDocument(answering(JSON.stringify(doc)), "/openapi.json"),
    ).toEqual(doc);
  });

  for (const body of ["null", "[]", "[1, 2]", '"text"', "42", "true"]) {
    it(`reads ${body} as an empty document, which no viewer recognises`, async () => {
      expect(await getDocument(answering(body), "/openapi.json")).toEqual({});
    });
  }
});

describe("a failed answer", () => {
  it("keeps a problem's fields when they have its shape (the control)", async () => {
    const error = await rejection(
      answering(
        JSON.stringify({
          status: 409,
          code: "conflict",
          title: "Conflict",
          detail: "It is taken.",
          context: { id: "a" },
          issues: [{ target: "body", path: "name", message: "taken" }],
        }),
        409,
      ).request("GET", "/x"),
    );
    expect(error.kind).toBe("problem");
    expect(error.code).toBe("conflict");
    expect(error.detail).toBe("It is taken.");
    expect(error.context).toEqual({ id: "a" });
    expect(error.issues).toEqual([
      { target: "body", path: "name", message: "taken" },
    ]);
  });

  it("drops the issues and fields of a problem that lack its shape", async () => {
    const error = await rejection(
      answering(
        JSON.stringify({
          status: 422,
          code: "invalid",
          title: "Invalid",
          detail: 7,
          context: [1],
          issues: [
            { target: "body", path: "name", message: "too short" },
            { path: "name", message: "no target" },
            "not an issue",
            3,
          ],
        }),
        422,
      ).request("GET", "/x"),
    );
    expect(error.kind).toBe("problem");
    expect(error.detail).toBeUndefined();
    expect(error.context).toEqual({});
    expect(error.issues).toEqual([
      { target: "body", path: "name", message: "too short" },
    ]);
  });
});
