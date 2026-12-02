# Two-person approval under impersonation — follow-up plan

Part of [the bun-auth plan](README.md) (a follow-up to PR-A4, §8). Status:
**decided by the user (2026-12-02)**: see [Decisions](#decisions). Written
against `develop` at `b30387b1` with better-auth 1.7.27. What it says of
today's code is **read from the code**; nothing here was measured, and
PR-T1's and PR-T3's tests are the measurement.

Related:
- #929: `sessionStepUp` accepted an impersonation session. Agent 1 is
  fixing it with `allowImpersonation` (default `false`), a second lock that
  stays.
- The role-binding gap ([Decisions](#decisions), 3) is a bun-security bug of
  its own, fixed in a separate PR.

## Contents

- [The problem](#the-problem)
- [Decisions](#decisions)
- [How two-person approval works today](#how-two-person-approval-works-today)
- [How better-auth impersonates](#how-better-auth-impersonates)
- [Why step-up alone does not fix it](#why-step-up-alone-does-not-fix-it)
- [The design](#the-design)
- [The cases](#the-cases)
- [PRs](#prs)
- [Names](#names)
- [Out of scope: what an identity admin can still do](#out-of-scope-what-an-identity-admin-can-still-do)

## The problem

bun-security's control plane can require **two operators** for a change:
one proposes it, and a different one approves it. better-auth's `admin`
plugin lets an admin **impersonate** any user. `authOperator` reports the
impersonated user as the operator. So one admin can be both operators:

- **Forward:** the admin proposes as themselves, impersonates operator B,
  and approves as B.
- **Reverse:** the admin impersonates operator A and proposes as A, then
  stops and approves as themselves.
- **Twice:** the admin impersonates A to propose and B to approve.

In each case the control plane sees two different operator ids, and one
person made the change.

## Decisions

The user's, 2026-12-02:

1. **bun-security learns the real actor.** `Operator` gains an optional
   `realActor`, and bun-auth's `authOperator` fills it from better-auth's
   `impersonatedBy`.
2. **An impersonated operator may make changes by default.**
   - `onBehalfOf` defaults to `"allow"`.
   - A decision (approve, reject, or close a review) is refused when the
     proposer's and the decider's **accountable people** overlap. A
     request's accountable people are the operator plus any `realActor`.
   - `"read-only"` and `"refuse"` are there for hosts that want them.
3. **Role bindings need a second person under `approvals: "two-person"`**,
   so one owner cannot bind a second approver alone. It is filed and fixed
   as its own bun-security bug, not in this plan's PRs.
4. **Chained impersonation gets a start-up warning** from bun-auth (see
   [The design](#the-design)).
5. **The names** in [Names](#names) are approved.

## How two-person approval works today

All in `packages/bun-security/lib/control/`:

- **The modes** (`options.ts`, `resolveSecurityApiOptions`):
  - `guard: "hook"` when a `stepUp` hook is set;
  - `"approvals"` when there is no hook and `approvals: "two-person"`;
  - `"none"` only with `allowWithoutStepUp`.
- **What opens an approval** (`plane.ts`, `#publishNow`; `routes.ts`,
  `guarded`, `publishWith`):
  - **A dangerous publish or rollback, under `approvals: "two-person"`.**
    This happens in both modes. In `"hook"` mode, `publishWith` runs the
    step-up first.
  - **Every step-up-guarded change in `"approvals"` mode.** This covers
    role bindings, service identities, bulk unbans and every publish
    (`forceApproval`), because `stepUp()` answers `false` there instead
    of throwing.
  - **An emergency publish.** It publishes at once and opens a `review`,
    which a second operator closes.
- **"A different operator"** (`plane.ts`, `#decideNow`) is one comparison,
  `approval.author === operator.id`, refused with `403 self_approval`. It
  keys on the **operator id only**. The approval stores `author` and
  `decidedBy` as ids, with no session.
- **The decision's own step-up** (`routes.ts`, `decideRoute`): approving a
  `pending` approval calls `stepUp()`. In `"approvals"` mode that answers
  `false` and the decision goes ahead. Closing a `review` takes no step-up,
  and neither does a rejection.
- **The audit:**
  - **The context.** `route.ts` (about lines 205–222) builds each request's
    audit context: `actor: { id, kind }` (`operator`, `break-glass` or
    `system`), the address, `sessionId` (from `Operator.sessionId`), the
    request id, the permissions checked, and whether a step-up was proven.
  - **Every entry.** `#who()` in `audit/log.ts` copies that context into
    every entry.
  - **The store.** `append` writes `actor.id` to an indexed `actor` column
    (`ix_<prefix>audit_actor`, `["actor", "n"]`, `store/sql.ts`). The chain
    check compares that column with the hashed body's `actor.id`
    (`audit/log.ts`, the verify pass), and the audit query filters by it.
- **The UI** (`packages/bun-ui/app/security/`):
  - `screens/approvals/ApprovalDetail.tsx` hides Approve and Reject when
    `approval.author === me.id`.
  - The approvals list and detail show `author` as an id.
  - `AuditEntry.tsx` already shows each entry's whole JSON.

## How better-auth impersonates

From `better-auth/dist/plugins/admin/routes.mjs` (1.7.27):

- **Making the session.** `POST /admin/impersonate-user` needs the `user`
  permission `impersonate`, which the default `admin` role has. It creates
  a **new session of the target user** with `impersonatedBy: <admin id>`.
  - That session expires after `impersonationSessionDuration`: 3600 s by
    default.
  - Its `createdAt` is now (#929).
- **The admin's own session stays alive** in the signed `admin_session`
  cookie.
- **Stopping.** `POST /admin/stop-impersonating` **deletes the
  impersonation session**. After that, the session id an audit entry
  recorded no longer leads to `impersonatedBy`: **the real actor must be
  captured at request time.**
- **Chains.** Impersonating another admin needs `impersonate-admins` (not in
  the default `admin` role) or `allowImpersonatingAdmins: true` (default
  `false`). With either, impersonation can chain: from an impersonation
  session of admin Y, impersonate B. B's session then says
  `impersonatedBy: Y`, and the admin at the top of the chain is not
  visible.
- **Hidden from the user.** The plugin filters impersonation sessions out of
  `/list-sessions`.

## Why step-up alone does not fix it

With #929's fix (`sessionStepUp` refuses an impersonation session):

| Path | `"hook"` mode | `"approvals"` mode |
|---|---|---|
| Propose while impersonating | blocked (step-up first) | **open** |
| Approve a `pending` approval while impersonating | blocked | **open**: no step-up |
| Close an emergency `review`, or reject, while impersonating | **open** | **open** |
| `allowImpersonation: true`, or a host's own hook | **open** | — |
| Who really acted, in the audit | not recorded | not recorded |

`"approvals"` mode is the one where two-person approval is the **only**
check. So the fix is in the comparison itself, not in step-up.

## The design

### bun-security (PR-T1)

- **`Operator.realActor?: { id: string; name?: string }`**: the person at
  the keyboard when it is not the operator (impersonation, a support tool,
  delegated access). Permissions stay the operator's.
- **Accountable people** of a request: `{ operator.id, realActor?.id }`.
- **The overlap check, in `#decideNow`**, the path every decision takes
  (approve, reject, close a review).
  - A decision is refused with `403 self_approval` when the decider's
    accountable people share anyone with the proposal's.
  - The message names the overlap, without saying whether it was the
    operator or the real actor that matched.
- **Recorded at request time** on the approval:
  - `authorRealActor` when it opens;
  - `decidedByRealActor` when it is decided;
  - `null` when there is none.
  - An approval opened before the upgrade has neither field, and is
    compared by id as today.
- **`onBehalfOf`** (a `createSecurityApi` option) says what an operator
  with a `realActor` may do:
  - `"allow"` (default): everything the operator may, under the overlap
    check;
  - `"read-only"`: reads pass, every change is `403 acting_on_behalf`;
  - `"refuse"`: every request is `403 acting_on_behalf`.
  - It is checked in `route.ts`, where the audit context is built, so a
    refusal is audited like any other.
- **The audit:**
  - **The context and entries.** `route.ts` adds `realActor` to the
    context's `actor` (`AuditActorDto.realActor`), only when present, and
    `#who()` copies it into every entry. Old entries' hashes do not change.
  - **Filtering by the admin needs a column.** `actor` stays the operator's
    id, so the column, its index and the chain check are unchanged. A new
    nullable `real_actor` column, indexed with `n` like `actor`, takes
    `actor.realActor.id`.
    - The chain check compares it with the body, as it does `actor`.
    - The audit query gains a `realActor` filter.
    - The memory store and `sqliteStore` / `postgresStore` gain it.
    - **3.4.0 alters the audit table on first open** (the user's decision,
      2026-12-02): a table made before it gets the column, its index and
      the rows filled when the store opens, with no `syncSchema` and no
      refusal, so an upgrade needs no step of its own. It is a nullable
      `ADD COLUMN` (no rewrite), the index `CONCURRENTLY` on Postgres, the
      fill in batches of 500 one row per statement; processes opening at
      once alter it once (a Postgres advisory lock, tried rather than
      waited on); a column or index another process added counts as done;
      the verify skips a row not filled yet; one `info` line is logged.
      control-plane.md §6.1 has the details.
- **`/operators/me`** returns `realActor`, so the UI can say who is acting.
- **The generated map.** bun-ui's `app/security/api/routes.gen.ts` is
  regenerated (`bun run gen:client`) in the same PR, per the repo's rule
  for a bun-security change to a schema.

### The security UI (PR-T2)

- **A banner**: "Acting for B (you are X)". It reads `/operators/me`'s
  `realActor`, which needs PR-T1's `gen:client`.
- **Approvals:**
  - Approve and Reject are hidden when the accountable people overlap
    (`me.id`, `me.realActor`, the approval's `author` and
    `authorRealActor`), with the reason.
  - The list and detail show "B (by X)".
- **The audit screen** needs nothing: `AuditEntry.tsx` already shows the
  entry's whole JSON. A "by X" in the row is optional polish.
- **The guide's element table** (`guides/security.md`) and its parsed
  example change with it.

### bun-auth (PR-T3)

- **`authOperator` sets `realActor`** when the session has
  `impersonatedBy`:
  - `id` is the impersonator's;
  - `name` comes from `(await auth.$context).internalAdapter.findUserById(impersonatedBy)`
    (the default naming applies), and is left out when the user is not
    found.
  - The lookup happens only on an impersonation session, so ordinary
    requests cost nothing more.
- **The chain warning (decision 4).** At start-up, bun-auth warns when the
  `admin` plugin allows impersonating admins (`allowImpersonatingAdmins:
  true`, or a role granting `impersonate-admins`). The warning says that a
  chained impersonation names only the last admin as `realActor`, so the
  overlap check cannot see the admin who started the chain. Per the main
  plan, bun-auth only warns and never changes the app's configuration.
- **`sessionStepUp`** keeps #929's `allowImpersonation: false`.

## The cases

X is an admin who can impersonate, A and B are operators. The verdicts are
under the default, `onBehalfOf: "allow"`.

| Case | What happens |
|---|---|
| 1. X proposes as X, approves while impersonating B | refused, `self_approval` (X on both sides) |
| 2. X proposes while impersonating A, approves as X | refused (X on both sides, through `authorRealActor`) |
| 3. X impersonates A to propose and B to approve | refused (X on both sides) |
| 4. X is also an owner, either order | refused, as 1 and 2 |
| 5. The impersonation expires or stops between the proposal and the decision | still refused: `authorRealActor` was recorded when the approval opened |
| 6. Closing a review, or rejecting, while impersonating | refused on overlap, like approving |
| 7. `"approvals"` mode and `"hook"` mode | the same check in both |
| 8. A chain: X impersonates admin Y, then B | not caught (`realActor` is Y); bun-auth warns at start-up when the configuration allows it |
| 9. An approval opened before the upgrade | compared by id, as today |
| 10. An admin impersonates B to see what B sees | allowed, and every change is attributed to X in the audit |
| 11. Two real people, A proposes and B approves | allowed (the negative control) |

## PRs

| PR | What | Package | Depends on | Estimate |
|---|---|---|---|---|
| **PR-T1** | `Operator.realActor`; `onBehalfOf` (`"allow"` default, `"read-only"`, `"refuse"`) with `403 acting_on_behalf`; the overlap check in `#decideNow`; `ApprovalDto.authorRealActor` and `decidedByRealActor`; `AuditActorDto.realActor` and the `real_actor` column with its index, query filter and chain check; `/operators/me` returns `realActor`; bun-ui's `routes.gen.ts` regenerated. Docs: control-plane.md §5.4 and §6.1 | bun-security (+ bun-ui's generated map) | — | ~2 d |
| **PR-T2** | The security UI: the banner, Approve and Reject hidden on overlap, "B (by X)"; `guides/security.md` and its parsed example | bun-ui | T1 | ~1 d |
| **PR-T3** | `authOperator` sets `realActor` (with the name lookup); the start-up chain warning; README and plan §8.1 | bun-auth | T1, #929 | ~0.5 d |
| **PR-T4** | `examples/bun-auth/04-security/impersonation.ts`, in the 04 style | examples | T3 | ~0.5 d |
| | **Total** | | | **~4 d** |

Agent 1 builds PR-T1 and PR-T3.

**The tests, each with a negative control:**
- **T1, the cases.** Cases 1 to 7, 9 and 11 under `"allow"`; case 11 is the
  control. Every change refused under `"read-only"` while reads pass, and
  every request refused under `"refuse"`.
- **T1, the audit.** An entry with `realActor` verifies in the chain, and
  entries from before the change still verify. A planted mismatch between
  `real_actor` and the body fails the verify. The `realActor` filter
  returns the admin's entries only.
- **T1, the upgrade.** Opening a store on a table made before 3.4.0 adds
  `real_actor` and fills it, on SQLite and Postgres, with stores opening
  at once; the control is a table already at the new shape, left alone
  with no line logged.
- **T3.** Runs on better-auth's real `admin` plugin: `impersonate-user`,
  then `stop-impersonating`. Covers forward, reverse and twice, and the
  start-up warning with and without `allowImpersonatingAdmins`.

## Names

Approved by the user, 2026-12-02:

| Name | Where | What |
|---|---|---|
| `Operator.realActor` | bun-security `./control` | `{ id: string; name?: string }`: the person acting when it is not the operator |
| `onBehalfOf` | `createSecurityApi` option | `"allow"` (default), `"read-only"` or `"refuse"`: what an operator with a `realActor` may do |
| `acting_on_behalf` | problem code (`403`) | a request refused under `"read-only"` or `"refuse"` |
| `ApprovalDto.authorRealActor`, `ApprovalDto.decidedByRealActor` | bun-security contract | the real actors, recorded at request time; `null` when none |
| `AuditActorDto.realActor` | bun-security contract | the same, on an audit entry's actor |
| `AuthOperator.realActor` | bun-auth `./security` | mirrors `Operator.realActor`, filled from `impersonatedBy` |
| `OperatorDto.realActor` | bun-security contract | `{ id; name? } \| null`: `GET /operators/me`'s real actor (approved 2026-12-02, with the rows below) |
| `AuditQuery.realActor`, `GET /audit?realActor=` | bun-security `./store`, the API | only entries made with that real actor |
| `AuditRecord.realActor` | bun-security `./store` | optional: the record's `real_actor` column, for the verify's comparison |

`self_approval` keeps its code.

## Out of scope: what an identity admin can still do

Two-person approval assumes one person cannot hold two identities. A
better-auth admin can make a second identity without impersonating. This
plan does not stop that, and the guide says so:

- **`set-password` or `set-email` on operator B, then a normal sign-in as
  B.** There is no `impersonatedBy`. B's TOTP still stops it when B has one.
  Whether an admin can turn B's two-factor off through
  `/admin/update-user` was **not measured**.
- **`create-user` then `set-role`, with `authorizeSecurityApi`.** There,
  security permissions come from better-auth roles.

The built-in RBAC's version of this, one owner binding a second approver
alone in `"hook"` mode, is decision 3's separate fix. Keeping identity
administration and security ownership in different hands is the
mitigation; alerts on admin actions that touch an operator could come
later.
