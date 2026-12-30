/**
 * The policy's JSON Schema, read from the management API's OpenAPI document
 * (its `SecurityPolicy` component, PR-AN2) once a session.
 */
import type { SchemaNode } from "./schema";
import { useQuery } from "@tanstack/react-query";
import { getText } from "../../../kit/i18n";
import { useSecurityClient } from "../../context";
import { nodeOrUndefined, POLICY_COMPONENT } from "./schema";
import { POLICY_SCHEMA_TEXT } from "./text";

/** The policy's JSON Schema from `GET /openapi.json`, read once a session. */
export function usePolicySchema() {
  const { client } = useSecurityClient();
  return useQuery({
    queryKey: ["openapi", "policy-schema"],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }): Promise<SchemaNode> => {
      const answer = await client.get("/openapi.json", { signal });
      const document = answer.ok ? answer.data : undefined;
      const components = nodeOrUndefined(nodeOrUndefined(document)?.components);
      const schemas = nodeOrUndefined(components?.schemas);
      const component = nodeOrUndefined(schemas?.[POLICY_COMPONENT]);
      if (component === undefined) {
        throw new Error(
          getText(POLICY_SCHEMA_TEXT)("noComponent", {
            component: POLICY_COMPONENT,
          }),
        );
      }
      return component;
    },
  });
}
