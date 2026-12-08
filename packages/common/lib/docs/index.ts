/**
 * The Standard Schema → JSON Schema converter, the OpenAPI 3.1 generator,
 * the AsyncAPI 3.0 generator and the serving/viewing half,
 * published as `@kingsleyweb/bun-common/lib/docs`. {@link generateOpenApi}
 * builds a document from a router's routes (`listRoutes`) and their
 * `.describe()` docs; {@link generateAsyncApi} builds one from its WebSocket
 * channels and SSE endpoints (plus `BunWebSocket.wsRoutes()`'s bare routes
 * and their `describeChannel()` docs); {@link toJsonSchema}, {@link liftComponents} and the
 * vendor converters are the standalone conversion half; {@link docsRouter}
 * serves the document(s) and the viewer pages, off by default: the pinned-CDN
 * ones (`./viewer`), and `"self-hosted"` (`./selfHosted`) — the
 * `@kingsleyweb/bun-ui/docs` bundle served from this origin, an optional
 * peer. {@link typesHash} hashes the documents for a typed client's change
 * detection, and {@link devTypes} serves them, with
 * that hash, to a typed client's watcher in development. The browser-safe document types are the
 * `./types` entry — this index pulls the router in, so it is
 * server-side.
 *
 * Nothing here imports a vendor package — the converters are structural
 * (the package's tests prove the import graph).
 */
export {
  type ConversionWarning,
  type ConvertContext,
  type JsonSchemaConverter,
  type JsonSchemaDialect,
  type JsonSchemaLike,
  registerJsonSchemaConverter,
  type SchemaDirection,
  toJsonSchema,
  type ToJsonSchemaOptions,
  withJsonSchema,
} from "./convert";
export {
  arktypeConverter,
  bunJobsConverter,
  valibotConverter,
  yupConverter,
  zodConverter,
} from "./converters";
export {
  liftComponents,
  type LiftComponentsOptions,
  type LiftedSchema,
} from "./lift";
export {
  collectRefs,
  danglingRefs,
  pruneSchemaComponents,
  resolveRef,
  SCHEMA_REF_PREFIX,
} from "./refs";
export {
  type AsyncApiSecurityScheme,
  type MappedAsyncApiScheme,
  type OpenApiSecurity,
  type OpenApiSecurityOptions,
  type OpenApiSecurityScheme,
  openApiSecurity,
  toAsyncApiSecurityScheme,
} from "./security";
export type { RouteDoc, RouteFileDoc, RouteResponseDoc } from "./routeDoc";
export { typesHash } from "./hash";
export {
  devTypes,
  type DevTypesAsyncApiSource,
  type DevTypesDocumentOptions,
  type DevTypesOpenApiSource,
  type DevTypesOptions,
  type DevTypesRouter,
} from "./devTypes";
export {
  type DocWarning,
  generateOpenApi,
  type OpenApi31Document,
  type OpenApiDocument,
  type OpenApiOptions,
  type OpenApiPathOptions,
  type OpenApiPathParam,
  type OpenApiPathResult,
  type OpenApiPathTemplate,
  type OpenApiResult,
  toOpenApiPath,
} from "./openapi";
export {
  type AsyncApiDocument,
  type AsyncApiOptions,
  type AsyncApiResult,
  type AsyncApiServerOptions,
  type AsyncApiWalkEntry,
  generateAsyncApi,
  type WsChannelDoc,
  type WsMessageDoc,
} from "./asyncapi";
export {
  type AsyncApiViewerName,
  docsRouter,
  type DocsRouterOptions,
  type OpenApiViewerName,
  type ViewerConfig,
} from "./router";
export {
  registerSelfHostedViewer,
  SELF_HOSTED_PACKAGE,
  type SelfHostedColorToken,
  type SelfHostedDocument,
  type SelfHostedLayout,
  type SelfHostedRegistration,
  type SelfHostedTheme,
  type SelfHostedViewerOptions,
} from "./selfHosted";
export {
  type AssetIntegrity,
  assetUrl,
  asyncApiUiPage,
  DOCS_CDN,
  type DocsCdnAssetOverride,
  type DocsCdnOptions,
  docsPageHeaders,
  type DocsPage,
  type PinnedAsset,
  rapidocPage,
  redocPage,
  resolveDocsCdn,
  type ResolvedDocsCdn,
  scalarPage,
  swaggerUiPage,
} from "./viewer";
