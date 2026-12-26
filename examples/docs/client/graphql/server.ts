import { BunHttpAdapter } from "@bunnery/common";

// A stand-in for a GraphQL API, answering two operations
// by name, as GraphQL over HTTP says.
interface GraphQLRequest {
  operationName?: string;
  variables?: Record<string, string>;
}

const names = new Map([["1", "Ada"]]);
const keysSeen = new Set<string>();

function execute(request: GraphQLRequest) {
  const { operationName, variables = {} } = request;
  const id = variables.id ?? "";
  if (operationName === "User") {
    const name = names.get(id);
    if (name) return { data: { user: { id, name } } };
    return {
      data: { user: null },
      errors: [{ message: `No user ${id}`, path: ["user"] }],
    };
  }
  names.set(id, variables.name ?? "");
  return { data: { rename: { id, name: names.get(id) } } };
}

const app = new BunHttpAdapter();

// Queries sent with GET, so a CDN can cache them.
app.get("/graphql", (req, res) => {
  const query = req.query as Record<string, string>;
  const variables = JSON.parse(query.variables ?? "{}");
  const operationName = query.operationName;
  res.json(execute({ operationName, variables }));
});

app.post("/graphql", (req, res) => {
  // The first attempt of each keyed mutation fails, as
  // when a connection drops before the answer arrives.
  const key = req.get("idempotency-key");
  if (key && !keysSeen.has(key)) {
    keysSeen.add(key);
    res.status(503).json({ errors: [{ message: "Try again" }] });
    return;
  }
  res.json(execute(req.body as GraphQLRequest));
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
