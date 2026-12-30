/**
 * The race both sides of the store kit's two-process pass run: the kit's
 * own side in the test process, the other in `crossprocess-worker.ts`.
 */
import type { SecurityStoreDriver, StoredDoc } from "../store/types";
import { isJsonObject } from "../policy/unchecked";
import type { StoreCrossProcessJob } from "./crossprocess-worker";
import { AUDIT_GENESIS_HASH } from "../store/shared";

/** The head version id a policy's stored document names; `null` without one. */
export function headOf(stored: StoredDoc | undefined): string | null {
  if (stored === undefined) return null;
  const { doc } = stored;
  const head = isJsonObject(doc) ? doc.head : undefined;
  if (typeof head !== "string") {
    throw new TypeError("a policy's stored document names no head");
  }
  return head;
}

/** What the worker won. */
export interface StoreCrossProcessResult {
  /** The revisions its writes produced. */
  readonly revisions: number[];
  /** The version ids its appends added. */
  readonly versions: string[];
  /** The audit entries its appends added, by number. */
  readonly audit: number[];
}

/**
 * Wins `count` writes of one document, `count` appends to one policy and
 * `count` audit entries, each read-then-compare-and-set, retried on a
 * refusal. The kit's own side
 * runs the same function.
 */
export async function raceStore(
  store: SecurityStoreDriver,
  job: Pick<StoreCrossProcessJob, "docId" | "policyId" | "count" | "side">,
): Promise<StoreCrossProcessResult> {
  const revisions: number[] = [];
  const versions: string[] = [];
  while (revisions.length < job.count) {
    const current = await store.get("service", job.docId);
    const result = await store.put(
      "service",
      job.docId,
      { side: job.side, at: revisions.length },
      current?.revision ?? null,
    );
    if (result.ok) revisions.push(result.revision);
    await Bun.sleep(0);
  }
  while (versions.length < job.count) {
    const head = await store.get("policy", job.policyId);
    const id = `${job.side}-${versions.length}`;
    const result = await store.appendVersion(
      job.policyId,
      { id, policy: { side: job.side } },
      headOf(head),
    );
    if (result.ok) versions.push(id);
    await Bun.sleep(0);
  }
  const audit: number[] = [];
  while (audit.length < job.count) {
    const head = await store.getAuditHead();
    const prevHash = head?.hash ?? AUDIT_GENESIS_HASH;
    const hash = new Bun.CryptoHasher("sha256")
      .update(`${prevHash}|${job.side}|${audit.length}`)
      .digest("hex");
    const result = await store.appendAudit(
      {
        hash,
        prevHash,
        at: audit.length,
        actor: job.side,
        action: "race",
        scope: "global",
        entry: { side: job.side, k: audit.length },
      },
      head?.hash ?? null,
    );
    if (result.ok) audit.push(result.n);
    await Bun.sleep(0);
  }
  return { revisions, versions, audit };
}

/** The ban race of the two-process pass: each side writes CAPTCHA bans of the same subjects, each naming its own profile. */
export interface StoreBanRace {
  /** The addresses both sides ban. */
  readonly subjects: readonly string[];
  /** The route profile this side's bans ask on. */
  readonly profile: string;
  /** How many times each subject is written. */
  readonly rounds: number;
}

/**
 * Writes `race.rounds` CAPTCHA bans of each of `race.subjects`, asking on
 * `race.profile`: run by both sides at once, a store that merges under its
 * write lock ends with both profiles on every subject. Answers how many it
 * wrote.
 */
export async function raceBans(
  store: SecurityStoreDriver,
  race: StoreBanRace,
): Promise<number> {
  const expiresAt = Date.now() + 3_600_000;
  let written = 0;
  for (let round = 0; round < race.rounds; round++) {
    for (const ip of race.subjects) {
      await store.upsertBan({
        scope: "global",
        subject: { type: "ip", value: ip },
        action: "captcha",
        reason: "too many failed sign-ins",
        source: "auto",
        expiresAt,
        rule: "counted:captcha:login:address",
        profiles: [race.profile],
      });
      written++;
      await Bun.sleep(0);
    }
  }
  return written;
}
