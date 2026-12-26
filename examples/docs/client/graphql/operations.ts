import type { TypedString } from "@bunnery/client/graphql";

// The operations, typed as a GraphQL code generator
// such as gql.tada or graphql-codegen would type them.
interface UserData {
  user: { id: string; name: string } | null;
}
interface RenameData {
  rename: { id: string; name: string };
}

export const UserQuery = `query User($id: ID!) {
  user(id: $id) { id name }
}` as TypedString<UserData, { id: string }>;

export const Rename = `mutation Rename($id: ID!, $name: String!) {
  rename(id: $id, name: $name) { id name }
}` as TypedString<RenameData, { id: string; name: string }>;
