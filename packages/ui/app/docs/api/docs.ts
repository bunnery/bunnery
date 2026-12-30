import type { JsonObject } from "@bunnery/contract";
import type { DocsClient } from "./client";

/**
 * A spec document as JSON. The viewers narrow the parts they render with
 * their own models.
 */
export type SpecDocument = JsonObject;

/** Query keys of the document read, under `["docs"]`. */
export const docsKeys = {
  /** Every docs read. */
  all: ["docs"] as const,
  /** The one document at a URL. */
  document: (url: string) => ["docs", "document", url] as const,
} satisfies Record<string, object>;

/** The document's kind, read from its own marker field. */
export type DocumentKind = "openapi" | "asyncapi";

/** What the document is: OpenAPI 3.1 when it carries `openapi`, AsyncAPI 3.0 for `asyncapi`, `null` when neither. */
export function documentKind(doc: SpecDocument): DocumentKind | null {
  if (typeof doc.asyncapi === "string") {
    return "asyncapi";
  }
  if (typeof doc.openapi === "string") {
    return "openapi";
  }
  return null;
}

/** `GET <documentUrl>`: the one document the viewer shows. */
export function getDocument(
  client: DocsClient,
  url: string,
  signal?: AbortSignal,
): Promise<SpecDocument> {
  return client.request("GET", url, { signal }).then((doc) =>
    // A JSON answer that is not an object is no OpenAPI or AsyncAPI
    // document: read as an empty one, it shows the viewer's "not a
    // document it can show" state.
    typeof doc === "object" && doc !== null && !Array.isArray(doc) ? doc : {},
  );
}
