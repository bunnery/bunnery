/**
 * The types of `@bunnery/nest/mtls`: @bunnery/common's, under the names a
 * Nest application imports them by. `ClientCertificate`, the type of the
 * parameter, is declared beside the decorator of the same name, which it
 * merges with.
 */
import type { RequireClientCertificateOptions } from "@bunnery/common/mtls";

/**
 * Options of `ClientCertificateGuard`: those of `requireClientCertificate()`
 * (`thumbprints`, `uris`, `match`; any one matching is enough, and with none
 * any believed certificate passes).
 */
export type ClientCertificateGuardOptions = RequireClientCertificateOptions;
