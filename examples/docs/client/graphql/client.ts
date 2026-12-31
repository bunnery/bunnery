import { createClient } from "@bunnery/client";
import { createGraphQLClient } from "@bunnery/client/graphql";
import { Rename, UserQuery } from "./operations";

const api = createClient({
  baseUrl: "http://localhost:3000",
  // Retries wait 300 ms, then 600: without the jitter
  // that spreads them out, so each run prints the same.
  retry: { jitter: 0 },
});
const gql = createGraphQLClient({
  client: api,
  url: "/graphql",
  method: "GET",
});

// A whole result: data, and no errors.
const ada = await gql.query(UserQuery, { id: "1" });
if (ada.ok && !ada.errors) console.log("User:", ada.data.user?.name);

// A partial result: data, with the errors beside it.
const nobody = await gql.query(UserQuery, { id: "2" });
if (nobody.ok && nobody.errors) {
  console.log("Data:", nobody.data?.user);
  console.log("Error:", nobody.errors[0]?.message);
}

// A mutation with a key may be retried: the first
// attempt fails, the second succeeds.
const renamed = await gql.mutate(
  Rename,
  { id: "1", name: "Ada Lovelace" },
  { idempotencyKey: "rename-1-ada-lovelace" },
);
if (renamed.ok) console.log("Renamed:", renamed.data?.rename.name);
