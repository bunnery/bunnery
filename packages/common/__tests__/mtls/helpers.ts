/**
 * Shared by the mTLS tests: a throwaway CA per test file, and a fetch that
 * presents a client certificate.
 */
import type { IssuedCertificate, TestCa } from "../../lib/mtls/testing";

/** The outcome of one TLS request: its status and body, or the error code. */
export type Outcome = { status: number; body: string } | { error: string };

/** Fetches `url` over TLS trusting `ca`, presenting `client` when given. */
export async function tlsFetch(
  url: string,
  ca: Pick<TestCa, "cert">,
  client?: Pick<IssuedCertificate, "cert" | "key">,
  init: RequestInit = {},
): Promise<Outcome> {
  try {
    const response = await fetch(url, {
      ...init,
      keepalive: false,
      tls: {
        ca: ca.cert,
        ...(client === undefined ? {} : { cert: client.cert, key: client.key }),
      },
    } as RequestInit);
    return { status: response.status, body: await response.text() };
  } catch (error) {
    return {
      error: String((error as { code?: string }).code ?? (error as Error).name),
    };
  }
}

/** Whether the outcome was refused at the handshake (no HTTP status). */
export function refused(outcome: Outcome): boolean {
  return "error" in outcome;
}
