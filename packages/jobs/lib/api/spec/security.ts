/**
 * Moved to @bunnery/common in AD (a) (plan `docs/plans/api-docs-generation/` §6.1).
 * This shim keeps the import sites and tests where they are, and translates
 * the one error the moved code throws: @bunnery/common's `ConfigError` becomes
 * @bunnery/jobs' own (a `JobsError`, code `"CONFIG"`), same message, the details
 * carried as the context — so `instanceof ConfigError` and
 * `error.context.scheme` keep holding for callers.
 */
import { ConfigError as BunCommonConfigError } from "@bunnery/common";
import type { OpenApiSecurity } from "@bunnery/common/lib/docs/security";
import { openApiSecurity as openApiSecurityBase } from "@bunnery/common/lib/docs/security";
import type { ResolvedJobsApiDocsOptions } from "../config";
import { ConfigError, readContext } from "../../shared/errors";

export {
  type AsyncApiSecurityScheme,
  type MappedAsyncApiScheme,
  type OpenApiSecurity,
  type OpenApiSecurityOptions,
  toAsyncApiSecurityScheme,
} from "@bunnery/common/lib/docs/security";

/**
 * The OpenAPI security declarations, over @bunnery/common's moved implementation.
 * See `@bunnery/common/lib/docs/security`.
 */
export function openApiSecurity(
  docs:
    Pick<ResolvedJobsApiDocsOptions, "securitySchemes" | "security"> | false,
): OpenApiSecurity {
  try {
    return openApiSecurityBase(docs);
  } catch (error) {
    if (error instanceof BunCommonConfigError) {
      throw new ConfigError(error.message, readContext(error.details));
    }
    throw error;
  }
}
