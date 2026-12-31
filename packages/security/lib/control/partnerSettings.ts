/**
 * The partner registry a control plane manages, and the one change of it
 * an approval carries out: the gateway settings. Kept apart from the
 * routes so the plane can apply an approved change without importing them.
 */
import { bodyOf } from "../store/bodies";
import type { PartnerRegistry, PartnerSettings } from "../partners/types";
import type { SecurityStoreDriver, StoredDoc } from "../store/types";
import { PARTNER_SETTINGS_ID } from "../partners/registry";
import { ApiProblem, conflict } from "./problems";

/** Each plane's registry. */
const REGISTRIES = new WeakMap<object, PartnerRegistry>();

/** Records the registry `plane` manages. */
export function attachPartners(plane: object, registry: PartnerRegistry): void {
  REGISTRIES.set(plane, registry);
}

/** The registry `plane` manages, or `undefined`. */
export function partnersOf(plane: object): PartnerRegistry | undefined {
  return REGISTRIES.get(plane);
}

/** The most clients a refusal names. */
const NAMED_CLIENTS = 20;

/** Whether a stored client relies on a client certificate: it authenticates with one, or binds its tokens to one. */
function usesCertificate(doc: StoredDoc): boolean {
  const body = bodyOf("partnerClient", doc);
  return (
    body.clientAuth.method === "tls_client_auth" ||
    body.tokenBinding.mode === "certificate"
  );
}

/**
 * Refuses settings that remove the certificate source while a client
 * relies on it: a `409` naming them (at most 20).
 */
export async function checkCertificateSource(
  store: SecurityStoreDriver,
  before: PartnerSettings | undefined,
  after: PartnerSettings,
): Promise<void> {
  if (before?.certificate === undefined || after.certificate !== undefined)
    return;
  const using: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.list(
      "partnerClient",
      { limit: 200, ...(cursor === undefined ? {} : { cursor }) },
      { open: false },
    );
    for (const doc of page.items) if (usesCertificate(doc)) using.push(doc.id);
    cursor = page.next;
  } while (cursor !== undefined);
  if (using.length === 0) return;
  throw new ApiProblem(
    409,
    "partner_certificate_source_in_use",
    `the certificate source cannot be removed while ${using.length === 1 ? "a client relies" : `${using.length} clients rely`} on a client certificate (tls_client_auth or certificate binding): change ${using.length === 1 ? "it" : "them"} first`,
    {
      clients: using.slice(0, NAMED_CLIENTS),
      params: { count: using.length },
    },
  );
}

/** The settings stored now, without who changed them, and their revision. */
export async function storedSettings(store: SecurityStoreDriver): Promise<{
  settings: PartnerSettings | undefined;
  doc: StoredDoc | undefined;
}> {
  const doc = await store.get("partnerSettings", PARTNER_SETTINGS_ID, {
    open: false,
  });
  if (doc === undefined) return { settings: undefined, doc: undefined };
  const {
    changedBy: _by,
    changeReason: _reason,
    ...settings
  } = bodyOf("partnerSettings", doc);
  return { settings, doc };
}

/**
 * Writes the gateway settings at `revision` through the registry, after the
 * certificate-source check: what an approved `partnerSettings.update` and
 * the route without approvals both run.
 */
export async function savePartnerSettings(
  store: SecurityStoreDriver,
  registry: PartnerRegistry,
  settings: PartnerSettings,
  revision: number | null,
  by: string,
  reason: string,
): Promise<number> {
  const { settings: before } = await storedSettings(store);
  await checkCertificateSource(store, before, settings);
  const written = await registry.putSettings(settings, {
    ifRevision: revision,
    by,
    reason,
  });
  if (!written.ok) {
    const now = await storedSettings(store);
    throw conflict(
      revision === null
        ? "the partner settings already exist"
        : `the partner settings changed since revision ${revision}`,
      now.doc === undefined
        ? null
        : { ...now.settings, revision: now.doc.revision },
      revision === null
        ? { kind: "partnerSettings" }
        : { kind: "partnerSettings", revision },
    );
  }
  return written.revision;
}
