/**
 * Stand-ins for the platforms the runtime adapters run on: each builds the
 * platform's arguments from a `Request`, as the platform would, and turns
 * what the adapter returns back into a `Response`.
 */
import type {
  AzureHttpRequest,
  AzureHttpResponseInit,
} from "../../lib/remote/adapters/azure";
import type {
  LambdaHttpEvent,
  LambdaHttpResult,
} from "../../lib/remote/adapters/lambda";

/**
 * How a Function URL builds a payload format 2.0 event: cookies split out,
 * a JSON body left as text, any other body base64.
 */
export async function toLambdaEvent(
  request: Request,
): Promise<[LambdaHttpEvent]> {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  let cookies: string[] | undefined;
  for (const [name, value] of request.headers) {
    if (name === "cookie") {
      cookies = value.split("; ");
    } else {
      headers[name] = value;
    }
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  const text = (request.headers.get("content-type") ?? "").includes("json");
  return [
    {
      version: "2.0",
      rawPath: url.pathname,
      rawQueryString: url.search.slice(1),
      headers,
      ...(cookies === undefined ? {} : { cookies }),
      ...(bytes.byteLength === 0
        ? {}
        : text
          ? { body: new TextDecoder().decode(bytes), isBase64Encoded: false }
          : { body: bytes.toBase64(), isBase64Encoded: true }),
      requestContext: {
        domainName: url.host,
        http: { method: request.method },
      },
    },
  ];
}

/** How a Function URL sends a payload format 2.0 result back. */
export function fromLambdaResult(result: LambdaHttpResult): Response {
  const headers = new Headers(result.headers);
  for (const cookie of result.cookies ?? []) {
    headers.append("set-cookie", cookie);
  }
  return new Response(Uint8Array.fromBase64(result.body), {
    status: result.statusCode,
    headers,
  });
}

/**
 * How the Azure Functions v4 host hands over a request: its own
 * `HttpRequest`, whose headers iterate as pairs and whose body is read with
 * `arrayBuffer()`. `rewrite` stands in for a host that parses and
 * re-serialises the body.
 */
export function toAzureRequest(
  request: Request,
  rewrite?: (text: string) => string,
): [AzureHttpRequest] {
  return [
    {
      method: request.method,
      url: request.url,
      headers: [...request.headers],
      arrayBuffer: async () => {
        const bytes = await request.arrayBuffer();
        if (rewrite === undefined || bytes.byteLength === 0) return bytes;
        try {
          return new TextEncoder().encode(
            rewrite(new TextDecoder().decode(bytes)),
          ).buffer as ArrayBuffer;
        } catch {
          return bytes;
        }
      },
    },
  ];
}

/** How the Azure host sends an `HttpResponseInit` back: bytes or a stream. */
export function fromAzureResponse(init: AzureHttpResponseInit): Response {
  return new Response(init.body, {
    status: init.status,
    headers: init.headers,
  });
}
