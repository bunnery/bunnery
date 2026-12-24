/**
 * The `application/problem+json` answers of the client-certificate checks,
 * in @bunnery/common's error style.
 */
import type { BunResponse } from "../BunResponse";

/** The `code` a client acts on, one per refusal. */
export type ClientCertificateProblemCode =
  | "client-certificate-required"
  | "client-certificate-unknown"
  | "client-certificate-malformed";

/** Each code's title. */
const TITLES: Readonly<Record<ClientCertificateProblemCode, string>> = {
  "client-certificate-required": "Client certificate required",
  "client-certificate-unknown": "Client certificate not recognised",
  "client-certificate-malformed": "Client certificate header malformed",
};

/**
 * Answers `status` with an RFC 9457 problem (`type`
 * `urn:bun-common:error:<code>`, `code`, `title`, `detail`) and
 * `Cache-Control: no-store`. Does nothing once the response has started.
 *
 * @internal
 */
export function sendCertificateProblem(
  res: BunResponse,
  status: 400 | 401,
  code: ClientCertificateProblemCode,
  detail: string,
): void {
  if (res.headersSent) return;
  res.status(status);
  res.setHeader("Content-Type", "application/problem+json");
  res.setHeader("Cache-Control", "no-store");
  res.send(
    JSON.stringify({
      type: `urn:bun-common:error:${code}`,
      title: TITLES[code],
      status,
      code,
      detail,
    }),
  );
}
