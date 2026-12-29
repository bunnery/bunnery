/** How the platform calls a function, as JSON. */
export interface FnEvent {
  method: string;
  url: string;
  headers: [string, string][];
  /** The body's bytes, in base64. */
  body: string;
}

/** What a function returns: the answer, as JSON. */
export interface FnResult {
  status: number;
  headers: [string, string][];
  /** The body's bytes, in base64. */
  body: string;
}

const bodiless = new Set(["GET", "HEAD"]);

/** The function's side: the event as a `Request`. */
export function toRequest(event: FnEvent): Request {
  const { method, url, headers } = event;
  if (bodiless.has(method)) {
    return new Request(url, { method, headers });
  }
  // The bytes as they were sent: never parsed again.
  const body = Uint8Array.fromBase64(event.body);
  return new Request(url, { method, headers, body });
}

/** The function's side: a `Response` as the result. */
export async function fromResponse(response: Response): Promise<FnResult> {
  const bytes = await response.bytes();
  return {
    status: response.status,
    headers: [...response.headers],
    body: bytes.toBase64(),
  };
}

/** The caller's side: a `Request` as the event. */
export async function toEvent(request: Request): Promise<FnEvent> {
  const bytes = await request.bytes();
  return {
    method: request.method,
    url: request.url,
    headers: [...request.headers],
    body: bytes.toBase64(),
  };
}

/** The caller's side: the result as a `Response`. */
export function toResponse(result: FnResult): Response {
  const body = Uint8Array.fromBase64(result.body);
  const { status, headers } = result;
  return new Response(body, { status, headers });
}

type Pairs = [string, string][];

/** Whether `value` is a list of `[name, value]` pairs. */
function isPairs(value: unknown): value is Pairs {
  if (!Array.isArray(value)) {
    return false;
  }
  return value.every(
    (pair: unknown) =>
      Array.isArray(pair) &&
      pair.length === 2 &&
      typeof pair[0] === "string" &&
      typeof pair[1] === "string",
  );
}

/** Reads an event from parsed JSON, or throws. */
export function readEvent(value: unknown): FnEvent {
  if (
    typeof value === "object" &&
    value !== null &&
    "method" in value &&
    typeof value.method === "string" &&
    "url" in value &&
    typeof value.url === "string" &&
    "headers" in value &&
    isPairs(value.headers) &&
    "body" in value &&
    typeof value.body === "string"
  ) {
    return {
      method: value.method,
      url: value.url,
      headers: value.headers,
      body: value.body,
    };
  }
  throw new TypeError("not an event");
}

/** Reads a result from parsed JSON, or throws. */
export function readResult(value: unknown): FnResult {
  if (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    typeof value.status === "number" &&
    "headers" in value &&
    isPairs(value.headers) &&
    "body" in value &&
    typeof value.body === "string"
  ) {
    return {
      status: value.status,
      headers: value.headers,
      body: value.body,
    };
  }
  throw new TypeError("not a result");
}
