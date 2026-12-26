import { memoryReplayStore, verifyDpopProof } from "@bunnery/signatures/server";

// The address clients call, as the proofs name it.
const origin = "http://localhost:3000";

// Each token you issued, and the key it is bound to.
const boundTo = new Map<string, string>();

function refuse(code: string) {
  return Response.json({ code }, { status: 401 });
}

// A proof is good once: keep its id while it could pass,
// its age limit of 300 seconds plus 30 of clock skew.
const replay = memoryReplayStore();
function firstUse(jti: string) {
  return replay.claim(`dpop:${jti}`, 330_000);
}

// The token endpoint: a proof with no token yet.
async function issueToken(request: Request) {
  const proof = request.headers.get("dpop") ?? "";
  const url = `${origin}/token`;
  const options = { method: "POST", url };
  const result = verifyDpopProof(proof, options);
  if (!result.ok) return refuse(result.code);
  const fresh = await firstUse(result.jti);
  if (!fresh) return refuse("dpop-replay");

  const token = crypto.randomUUID();
  boundTo.set(token, result.jkt);
  return Response.json({ token, type: "DPoP" });
}

// The API: the token, and a proof made with its key.
async function listOrders(request: Request) {
  const header = request.headers.get("authorization");
  const token = header?.replace(/^DPoP /, "") ?? "";
  const jkt = boundTo.get(token);
  if (!jkt) return refuse("unknown-token");

  const proof = request.headers.get("dpop") ?? "";
  const result = verifyDpopProof(proof, {
    method: "GET",
    url: `${origin}/orders`,
    accessToken: token,
    jkt,
  });
  if (!result.ok) return refuse(result.code);
  const fresh = await firstUse(result.jti);
  if (!fresh) return refuse("dpop-replay");

  return Response.json({ orders: ["bread", "milk"] });
}

Bun.serve({
  port: 3000,
  routes: {
    "/token": { POST: issueToken },
    "/orders": { GET: listOrders },
  },
});

console.log("Listening on http://localhost:3000");
