/**
 * `applyErrorTransforms(request, response)`: an adapter of your own that
 * answers an error outside `res` names the request by the `Request` it
 * served. A socket-free `fetch(request)` serves a copy of the caller's
 * `Request`, so `req.request` is not the caller's object; the caller's one,
 * `req.request` and the `BunRequest` all find the request's `errors: true`
 * transforms. A `Request` bunnery never served gets the response back as it
 * was, as a request with no such transform does.
 */
import type {
  BunRequest,
  BunResponse,
  BunResponseTransform,
  NextFunction,
} from "../lib";
import { afterEach, describe, expect, it } from "bun:test";
import { applyErrorTransforms, BunRouter, noopLogger } from "../lib";

/** A transform that marks the answer it is given. */
const signing: BunResponseTransform = {
  transform: (response) => {
    const headers = new Headers(response.headers);
    headers.set("x-signature", "signed");
    return new Response(response.body, { status: response.status, headers });
  },
};

/** The app's own error answer. */
const errorAnswer = (): Response =>
  new Response("Something went wrong", { status: 500 });

/** What a router saw of the request it served. */
interface Served {
  /** The router: its `/broken` route throws, after a middleware registered {@link signing}. */
  router: BunRouter;
  /** The `BunRequest` of each request, in order. */
  requests: BunRequest[];
}

/** A router whose middleware registers {@link signing} (`errors: true` unless `errors` is false) and whose `/broken` throws. */
function serving(errors = true): Served {
  const router = new BunRouter();
  router.setLogger(noopLogger);
  const requests: BunRequest[] = [];
  router.use((req: BunRequest, res: BunResponse, next: NextFunction) => {
    requests.push(req);
    res.addResponseTransform(signing, { errors });
    next();
  });
  router.get("/broken", () => {
    throw new Error("the database is down");
  });
  return { router, requests };
}

/** `router.fetch(request)`, answering a thrown error with {@link errorAnswer} through `applyErrorTransforms(request, …)`. */
async function ownAdapter(
  router: BunRouter,
  request: Request,
): Promise<Response> {
  try {
    return await router.fetch(request);
  } catch {
    return applyErrorTransforms(request, errorAnswer());
  }
}

const servers: { stop: (force?: boolean) => unknown }[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

describe("applyErrorTransforms(request, response), the Request form", () => {
  it("applies an errors: true transform with the Request passed to router.fetch(), after it throws", async () => {
    const { router, requests } = serving();
    const request = new Request("http://localhost/broken");
    const answer = await ownAdapter(router, request);
    expect(answer.status).toBe(500);
    expect(answer.headers.get("x-signature")).toBe("signed");
    expect(await answer.text()).toBe("Something went wrong");
    // The reason it needs the caller's form: the handlers saw a copy.
    expect(requests[0]?.request).not.toBe(request);
  });

  it("finds them by req.request too", async () => {
    const { router, requests } = serving();
    await ownAdapter(router, new Request("http://localhost/broken"));
    const answer = applyErrorTransforms(requests[0].request, errorAnswer());
    expect(answer.headers.get("x-signature")).toBe("signed");
  });

  it("control: a transform registered without errors: true is not applied", async () => {
    const { router } = serving(false);
    const request = new Request("http://localhost/broken");
    const answer = await ownAdapter(router, request);
    expect(answer.headers.has("x-signature")).toBe(false);
  });

  it("a Request bunnery never served gets the same Response back", async () => {
    const { router } = serving();
    // One that was served, with the same URL, so a lookup by URL would find it.
    await ownAdapter(router, new Request("http://localhost/broken"));
    const response = errorAnswer();
    const foreign = new Request("http://localhost/broken");
    expect(applyErrorTransforms(foreign, response)).toBe(response);
    expect(response.headers.has("x-signature")).toBe(false);
  });

  it("works on a request Bun.serve served, through router.fetch(request)", async () => {
    const { router } = serving();
    const server = Bun.serve({
      port: 0,
      fetch: (request) => ownAdapter(router, request),
    });
    servers.push(server);
    const answer = await fetch(new URL("/broken", server.url));
    expect(answer.status).toBe(500);
    expect(answer.headers.get("x-signature")).toBe("signed");
  });

  it("works on a foreign request-like, which fetch() serves as passed", async () => {
    const { router, requests } = serving();
    const foreign = {
      url: "http://localhost/broken",
      method: "GET",
      headers: new Headers(),
      signal: {},
      body: null,
      bodyUsed: false,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Request;
    const answer = await ownAdapter(router, foreign);
    expect(requests[0]?.request).toBe(foreign);
    expect(answer.headers.get("x-signature")).toBe("signed");
  });
});

describe("applyErrorTransforms(req, response), the BunRequest form", () => {
  it("still applies them", async () => {
    const { router, requests } = serving();
    await ownAdapter(router, new Request("http://localhost/broken"));
    const answer = applyErrorTransforms(requests[0], errorAnswer());
    expect(answer.headers.get("x-signature")).toBe("signed");
  });

  it("control: a BunRequest with none gives the same Response back", async () => {
    const { router, requests } = serving(false);
    await ownAdapter(router, new Request("http://localhost/broken"));
    const response = errorAnswer();
    expect(applyErrorTransforms(requests[0], response)).toBe(response);
  });
});

describe("what the Request form keeps", () => {
  /** Serves one request in a scope of its own, answering weak references to the caller's Request and to its BunRequest, and the Request when `keep` is set. */
  async function serveOnce(keep: boolean): Promise<{
    caller: WeakRef<Request>;
    served: WeakRef<BunRequest>;
    kept: Request | undefined;
  }> {
    const { router, requests } = serving();
    const request = new Request("http://localhost/broken");
    const answer = await ownAdapter(router, request);
    expect(answer.headers.get("x-signature")).toBe("signed");
    await answer.text();
    const served = new WeakRef(requests.splice(0)[0]);
    return {
      caller: new WeakRef(request),
      served,
      kept: keep ? request : undefined,
    };
  }

  /** Collects until `ref` is gone, or gives up after `rounds`. */
  async function collected(
    ref: WeakRef<object>,
    rounds = 20,
  ): Promise<boolean> {
    for (let round = 0; round < rounds; round++) {
      Bun.gc(true);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (ref.deref() === undefined) {
        return true;
      }
    }
    return false;
  }

  it("holds nothing once the caller drops its Request", async () => {
    const { caller, served } = await serveOnce(false);
    expect(await collected(caller)).toBe(true);
    expect(await collected(served)).toBe(true);
  });

  it("control: while the caller keeps its Request, the request it was served as is kept with it", async () => {
    const { served, kept } = await serveOnce(true);
    expect(await collected(served, 5)).toBe(false);
    expect(kept).toBeInstanceOf(Request);
  });
});
