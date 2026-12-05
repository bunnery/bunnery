# Idle timeout: sign out or lock an inactive admin

Part of [the bun-security plan](README.md). Issue
[#977](https://github.com/kingsloob1/bun-node/issues/977). Status: **approved by
the user 2026-12-05, being built** ([Decisions](#14-decisions)).
Written against `develop` at `1f448a12`, better-auth 1.7.27.
Marks: **[S]** read in the source, **[M]** measured
([evidence](evidence/idle-timeout/README.md)), **[D]** a design decision,
**[I]** inferred, **[U]** not verified.

## Summary

An admin opens a new **Sessions** screen in the security UI and turns on an
idle timeout: how long someone may be inactive, what counts as activity, and
what happens at the end. It is off until someone turns it on.

When time is nearly up, a popup counts down with two buttons: **Stay signed
in** and **Sign out now**. If nobody answers, the person is either signed out,
or the screen locks. A locked screen shows nothing of the page behind it and
opens again with a password, an authenticator code, or both. Half-filled
forms are still there afterwards.

The **server** decides, not the browser. It keeps the time of each person's
last real activity. Screens that refresh themselves do not count, so a
forgotten tab no longer keeps anyone in. Once time is up, the server refuses
every request from that session and closes its live updates, even if someone
tampers with the page.

We tested the suspicion in the issue, and it is half right. A forgotten
security screen does keep extending the session in better-auth's database, for
as long as the browser's cookie lasts. It does not renew that cookie, so the
browser does lose access in the end (by default, after 7 days).

Two limits to know:

- The **lock covers the security admin only**. Other pages of your app that
  use the same sign-in stay open. Signing out covers both.
- Someone who has **stolen a session** can pretend to be active. This protects
  an unattended computer, not a stolen cookie.

It is seven pull requests, about 14 working days.

## Contents

1. [What was tested](#1-what-was-tested)
2. [The setting](#2-the-setting)
3. [How the server enforces it](#3-how-the-server-enforces-it)
4. [The live stream](#4-the-live-stream)
5. [Host hooks, and bun-auth's](#5-host-hooks-and-bun-auths)
6. [Unlocking](#6-unlocking)
7. [Break-glass, machines and impersonation](#7-break-glass-machines-and-impersonation)
8. [Upgrade safety](#8-upgrade-safety)
9. [The UI](#9-the-ui)
10. [Threats](#10-threats)
11. [Names and HTTP contract](#11-names-and-http-contract)
12. [Pull requests](#12-pull-requests)
13. [Not proven, and bugs found](#13-not-proven-and-bugs-found)
14. [Decisions](#14-decisions)

## 1. What was tested

| Question | Answer [M] |
|---|---|
| Does the UI's polling keep a better-auth session alive? | **On the server, yes; in the browser, no.** The real UI, left on Approvals in Chrome with 60 s sessions: the row always had 45 s left, but the cookie ended at 60 s and the next poll got `401`. `resolveSession` (`bun-auth/lib/session.ts`) reads the session in process, so no renewed cookie is sent |
| Does an open live stream end with the session? | **No.** 70 s after the host stopped accepting the operator, it still delivered a new ban |
| Can a code alone be checked for a signed-in person? | **Yes**, with no new session. But better-auth accepts the **same code twice**, and 30 wrong codes locked nothing. We must limit tries and reuse ourselves |
| Can a password be checked without a new session? | **Yes**, `auth.api.verifyPassword` |
| Can a session be ended by its id? | **Yes.** With better-auth's cookie cache on, the host still accepts the old cookie until the cache expires (§5) |
| Can the page be removed while typed input survives? | **Yes.** Text, selects and an open dialog's fields survive. Scroll positions and a dialog's "on top" state are restored by hand |

One consequence [M]: a host with short better-auth sessions (an hour, say)
signs out even an **active** security admin when the cookie ends, unless
another page of the app renews it. That is today's behaviour; this plan does
not change it.

## 2. The setting

One setting for the whole control plane:

| Field | Values | Default |
|---|---|---|
| `enabled` | on or off | off |
| `timeout` | 1 minute to 24 hours | `"15m"` |
| `warnBefore` | 10 seconds to half the timeout | `"60s"`, or half the timeout if that is shorter |
| `activity` | one or more of `pointer`, `keyboard`, `scroll`, `navigation`, `read`, `write` | `pointer`, `keyboard`, `navigation`, `write` |
| `onExpire` | `logout` or `lock` | `logout` |
| `unlockWith` | `password`, `totp` or `password+totp` | `password` |

`navigation` is opening another screen. `read` is loading data by hand: a
search, a filter, the next page, a refresh button.

- **Global, not per role** [D]. A host with its own `authorize` has no
  built-in roles (`control/options.ts`), so a per-role setting could not work
  everywhere.
- **Stored** as a document of a new kind, `sessionPolicy`, with a revision:
  two admins saving at once get a `409`, as elsewhere.
- **Permission:** a new `sessions:write`, in the `admin` role. Everyone can
  read the rule that applies to them.
- **Confirming a change:** every save needs step-up. Under two-person
  approvals it always waits for a second operator, as role bindings do (#932),
  because a longer timeout weakens everyone's protection. Break-glass saves at
  once and is audited.
- **Deploy-time ceiling:** `createSecurityApi({ sessions: { maxIdle: "15m" } })`.
  With it, the timeout is on from the start at that length, and no admin can
  turn it off or exceed it. A stored longer value is treated as the ceiling.
- **Refused at save** (`422`, with the reason): no `sessions` hook; a caller
  with no session id; `lock` where the host cannot check the chosen unlock.
- **Audit:** `sessionPolicy.update` (before and after), `session.expire`,
  `session.lock`, `session.unlock`, `session.unlockFailed`. "Stay signed in"
  is not audited; it would flood the log.

## 3. How the server enforces it

**What is stored.** One small document per session, of a new kind
`operatorSession`. Its id is a hash of the operator and session ids, after
`live:` while it is open and `ended:` afterwards, so the pass reads only open
sessions. It holds
`state` (`active`, `locked` or `ended`), `lastActivityAt`, the failed unlock
count, and whether this browser understands locking: it does once it has
asked about its session (`GET /session` or `POST /session/activity`), which
an older UI never does. Every control-plane
instance reads the same store, so any number of processes agree. Both new
kinds stay out of the change feed, as `agentHealth` does (`store/shared.ts:614`).

**What counts as activity.**

| Source | How the server knows | Extends? |
|---|---|---|
| A change (any request that is not a read) | The server sees it | If `write` is chosen |
| Mouse, keys, scroll, navigation, manual reads | The browser reports it: `POST /session/activity` | If that kind is chosen |
| "Stay signed in" | The browser reports `confirm` | Always |
| Background refreshes (five screens poll every 10 to 15 s [S]), the live stream, reloads | Nothing is reported | **Never** |

So an ordinary request never extends a session, and the server need not guess
which reads are background ones. The browser is trusted for one thing only:
saying that a person did something. Reports need the CSRF header, are sent at
most every 20 s, and carry no detail of what was typed or clicked.

**In the last `warnBefore` seconds only `confirm` and a change count.** Moving
the mouse over the popup does not dismiss it. A change still counts because an
older UI shows no popup, and would sign out someone who is working. The browser sends any unsent activity just
before that window opens.

**The check.** One function runs after `authenticate`, in `addRoute`
(`control/route.ts:131`) and in the WebSocket guard
(`control/live/transports.ts:155`), which today authenticates separately:

1. Read the session's document (one read by key). None yet: create it.
2. If it is active and past the timeout, mark it `ended` or `locked`, using a
   compare-and-set so only one instance does it, audits it and ends the host
   session.
3. Refuse `ended` with `401 session_expired`, and `locked` with
   `401 session_locked`. `/session` routes still answer (§11).

The setting is cached for 5 s per instance. The server's clock decides; each
answer says how many milliseconds **remain**, so a wrong clock on the admin's
computer does not matter. Instances must agree on the time to within a few
seconds.

**When nobody asks.** Every 10 s each instance looks for sessions past their
time, so a closed laptop is also signed out and audited. Ended records are
kept for 90 days, so an old cookie cannot return as a "new" session.

**If the store cannot be read**, the request fails as other requests do then.
It is never let through.

## 4. The live stream

The host session is checked only when the stream opens; later re-checks look at
permissions alone (`REAUTHORIZE_MS`, `control/live/hub.ts:120` [S]). So each
instance also checks the sessions of its own open connections every 10 s, and
closes the stream of any that is not active:

- WebSocket: close code `4401`.
- Server-sent events: the stream ends; reconnecting gets the `401`.

Up to 10 s of updates can still reach an expired tab. The UI has already hidden
the page by then. After an unlock the UI opens a new stream and refetches.

## 5. Host hooks, and bun-auth's

bun-security owns no sign-ins (D16), so the host supplies four things in one
new option. Only `end` is required:

```ts
createSecurityApi({
  sessions: {
    end: async (operator, exchange) => { /* end this session */ },
    factors: async (operator) => ["password", "totp"], // for `lock`
    verify: async (req, operator, given) => true,      // for `lock`
    maxIdle: "15m",                                    // optional ceiling
  },
});
```

`end` gets the operator, not a request, because the 10 s pass has no request.
`exchange` (`{ req, res }`) is present when there is one, so cookies can be
cleared.

**bun-auth:** `authSessions(auth)` from `@kingsleyweb/bun-auth/security`
returns all of it:

```ts
createSecurityApi({
  authenticate: authOperator(auth),
  sessions: { ...authSessions(auth), maxIdle: "15m" },
});
```

- **`end`** finds the session by id and deletes it [M]. With a request it also
  calls better-auth's own `/sign-out` and passes its cookies on. That matters
  with the cookie cache: otherwise the sign-in page could still think the
  person is signed in and send them straight back, in a loop. `/sign-out` clears
  those cookies even after the session is gone [M].
- **`factors`** reads whether the account has a password and a **verified**
  authenticator.
- **`verify`** uses `auth.api.verifyPassword` and `auth.api.verifyTOTP` on the
  existing session. `stepUpHandler` cannot do this: it always starts with the
  password and makes a new session.

## 6. Unlocking

`POST /session/unlock` with `password`, `code`, or both, as the setting says.

- **Five wrong tries, then signed out.** The try is counted in the session's
  document **before** the check, so parallel guesses on several instances are
  still five.
- **Each code works once** (`claimKey`), since better-auth accepts it twice [M].
- A wrong try answers `422 unlock_failed` with the tries left. Not `401`: that
  would send the UI to the sign-in page. When both are asked for, it does not
  say which was wrong.
- **Unlocking is not step-up.** A dangerous change still asks for its own
  confirmation. bun-auth records factors only on a new session, and none is
  made [S].
- Recovery codes do not unlock. The lock screen offers **Sign out instead**.
- Someone without the required password or authenticator (a social sign-in,
  for example) is signed out instead of locked, as is anyone when `factors`
  fails or takes over 10 s.
- A locked session stays locked until it is unlocked or signed out, across
  the 10 s passes. One locked for 90 days is signed out, the host's session
  included, so its cookie cannot come back as a new session.
- A host gives `factors` and `verify` together, or neither; saving `lock`
  without them is refused.

## 7. Break-glass, machines and impersonation

- **Break-glass** sessions follow the same timeout, never lock, and end by
  having their token refused. Their 15-minute lifetime still applies.
- **Callers without a session id** (a script with an API key) are exempt: there
  is no screen to leave unattended.
- **Impersonated sessions** (`realActor`) are signed out, never locked: the
  person at the keyboard does not know that account's password.

## 8. Upgrade safety

- **Off by default.** Without the setting or a ceiling, nothing is tracked and
  no session documents are written.
- **No schema migration.** Documents share one table, and the list of kinds is
  in code, not in the database [S].
- **Turn it on after every instance is upgraded.** An older instance does not
  enforce it. The Sessions screen and the docs say so. Do the same before
  setting `maxIdle`.

| Combination | What happens |
|---|---|
| New UI, old API | `/meta` does not mention idle sessions: no tracking, no popup, no Sessions screen |
| Old UI, new API, timeout on | No popup. Only changes count as activity. The person is **signed out, never locked**: an old UI would treat `session_locked` as "not signed in" and loop |
| Two-person approval of the setting, seen in an old UI | The approval shows with a blank action name |

## 9. The UI

The tracker, popup and lock screen go in bun-ui's kit (`app/kit/idle/`). They
take an object of four calls (state, activity, unlock, end), so the jobs UI can
use them later by supplying its own. They use the kit's existing colours, type,
`Dialog`, `Field` and `Button`. The countdown is the one prominent element.

### 9.1 The popup

```
┌──────────────────────────────────────────────┐
│ Are you still there?                         │
│                                              │
│ 0:47                                         │
│ You will be signed out when the time is up,  │
│ because there has been no activity.          │
│                                              │
│               [ Sign out now ] [Stay signed in]
└──────────────────────────────────────────────┘
```

With `lock`, the sentence is "This screen will lock when the time is up. Your
unsaved changes are kept." On a phone it fills the width at the bottom, with
the buttons stacked and "Stay signed in" first.

- Focus starts on "Stay signed in". Escape and clicking outside do nothing.
- It appears above any dialog already open.
- Screen readers hear the message once, then at 30 and 10 seconds.
- If the server cannot be reached: "Could not reach the server. Trying again."
  At zero the page is covered anyway.

### 9.2 The lock screen

```
                 Security is locked
        Signed in as Ada Obi (ada@example.com)

        Password
        [ Your password                      ]
        Authenticator code
        [ 123456                             ]
        That did not match. 3 tries left.

        [ Unlock ]   Sign out instead

```

- Only the fields the setting asks for appear. Each is required, and the code
  must be six digits; the message sits next to the field.
- **The page is taken out of the document**, not blurred or covered, so it
  cannot be revealed by deleting an overlay. React keeps it in memory, which is
  how unsaved input survives [M]. The tab's title becomes neutral, and polling
  stops.
- On the UI's own page, the address bar's filters (which can hold an IP
  address) are hidden and put back after unlocking. In an embedded UI the host
  owns the address bar, so they stay.
- **Reloading while locked** shows the lock screen and loads nothing else, but
  unsaved input is lost.
- If a **different person** has signed in meanwhile, the kept page is thrown
  away and the UI starts afresh.

### 9.3 Signed out

The UI calls `POST /session/end` to clear cookies, then uses the host's existing
`unauthorized` redirect or `onUnauthorized` callback, which already returns to
the same screen. With neither, today's "Sign in required" screen says "You were
signed out after 15 minutes without activity."

### 9.4 The Sessions screen

```
Sessions
Sign out people who leave the security admin unattended.

[x] Sign out or lock after inactivity

After                     Warn this long before
[ 15m      ]              [ 60s      ]
This server allows at most 15m.

What counts as activity
[x] Mouse or touch   [x] Keyboard        [ ] Scrolling
[x] Opening a screen [ ] Loading data    [x] Making a change

When the time is up
(o) Sign out   ( ) Lock the screen
      Unlock with  [ Password            v ]

                                     [ Save changes ]
```

It has a skeleton while loading, an error with "Try again", and the server's
own validation rules. Without a `sessions` hook it explains what the host must
add, and the form is read-only. On a phone it is one column.

### 9.5 Tabs, sleep, motion, embedding

- **Several tabs:** activity in one counts in all, because the server holds the
  time. Tabs also tell each other at once (`BroadcastChannel`), and each asks
  the server before showing the popup. Unlocking one unlocks all.
- **Sleep and clock changes:** on waking, or after any gap in its timer, the UI
  covers the page first if time seems up, then asks the server.
- **Motion:** the popup and lock fade in and out in 150 to 250 ms. The data is
  removed at once; only the lock screen fades. Reduced motion removes the fade.
  The countdown does not animate.
- **Embedded** (`mountSecurityUi`): activity anywhere on the host's page counts.
  The popup covers the page; the lock replaces the security UI only.
  `unmount()` removes every listener and timer.

## 10. Threats

| Threat | Answer |
|---|---|
| Someone sits down at an unattended computer | The purpose. Signed out or locked |
| The page is edited, or timers are blocked | The server refuses anyway |
| A forgotten tab keeps refreshing | Refreshing never counts |
| Another website keeps the session alive | Reports need the CSRF header and a trusted origin |
| Guessing the unlock | Five tries, codes used once, then signed out |
| Replaying an old cookie after sign-out | The record is kept 90 days and refuses it |
| An admin sets a very long timeout | Step-up, second operator, audit, and the ceiling |

**Not protected against:**

- **A stolen cookie, or a malicious script in the page.** It can report activity
  for as long as the host session lives.
- **Developer tools on a locked screen.** The page's data is still in the
  browser's memory. Choose sign-out where that matters.
- **The rest of the host's app while locked** (§ Summary).
- **The host's other pages for a few minutes after sign-out**, if better-auth's
  cookie cache is on and nothing cleared the browser's cookies (the computer was
  asleep).
- **A device that fakes mouse movement.** Leave out `pointer` if that matters.

## 11. Names and HTTP contract

Everything new and public. The user approved the names on 2026-12-05.

| Where | Name | What it is |
|---|---|---|
| bun-security option | `sessions: { end, factors?, verify?, maxIdle? }` | The host hooks (§5) |
| bun-security types | `OperatorSessionsOptions`, `SessionPolicy`, `SessionStateDto`, `SessionActivityKind`, `UnlockFactor` | Their shapes |
| bun-security permission | `sessions:write` | Change the setting; in role `admin` |
| bun-security error codes | `session_expired` (401), `session_locked` (401), `unlock_failed` (422) | |
| bun-security live close code | `LIVE_CLOSE_CODES.session` = `4401` | Session expired or locked |
| bun-security document kinds | `sessionPolicy`, `operatorSession` | |
| bun-security approval and audit actions | `sessionPolicy.update` | Both |
| bun-security audit actions | `session.expire`, `session.lock`, `session.unlock`, `session.unlockFailed` | |
| bun-auth `./security` | `authSessions(auth)` | Ready-made hooks |
| bun-ui section | `sessions`, "Sessions", `/sessions` | Appears in host side menus too |

| Request | Body | Answer | Who |
|---|---|---|---|
| `GET /meta` | | adds `sessions: boolean` (hooks are set) | as now |
| `GET /session` | | `{ operatorId, idle: null \| { state, timeoutMs, remainingMs, warnBeforeMs, activity, onExpire, unlockWith } }` (`timeoutMs`, the length in force, added in PR-IT6 with the user's approval) | any operator, also when locked |
| `POST /session/activity` | `{ kinds: ["pointer", …, "confirm"] }` | as `GET /session` | any operator, not when locked |
| `POST /session/unlock` | `{ password?, code? }` | as `GET /session`; `422 unlock_failed` with `attemptsLeft`; `401 session_expired` after the fifth | a locked operator |
| `POST /session/end` | | `204`, with the host's cookie-clearing headers | any operator, also when locked or expired |
| `GET /session-policy` | | `{ policy, revision, maxIdle }` | `sessions:write` |
| `PUT /session-policy` | `{ policy, revision }` | `200`; `202` (approval); `401 step_up_required`; `409`; `422` | `sessions:write` and step-up |

Kit components are internal and need no approval.

## 12. Pull requests

In order. Each is usable and safe alone; the feature stays off throughout.

| PR | What | Tests beyond the usual | Size |
|---|---|---|---|
| **PR-IT0** | One shared "who is calling" step for HTTP and the WebSocket, so both apply the same rules (§13) | The same answers on both; a negative control | 0.5 day |
| **PR-IT1** | bun-security: the setting, session records, the check, the 10 s pass, closing streams; sign-out only | Fake clock; two instances on one store expire a session once; polling never extends; `write` without reports; ceiling; approvals; the store conformance kit with both kinds on every driver | 4 days |
| **PR-IT2** | bun-security: locking and unlocking | Parallel wrong tries stay at five; a code used once; old UI signed out, not locked | 1.5 days |
| **PR-IT3** | bun-auth: `authSessions` | Real better-auth: password, code, both; unverified authenticator; cookie cache on, no loop; the better-auth 1.7.8 column | 1.5 days |
| **PR-IT4** | bun-ui kit: tracker, popup, lock | Fake timers; leak ledger; input kept; other-person case; no listeners when off | 3 days |
| **PR-IT5** | bun-ui `/security`: wiring and the Sessions screen | Chrome at 390, 768 and 1440 px; two tabs; reduced motion; the accessibility checks; embedded; bundle budget; tree-shaking | 2.5 days |
| **PR-IT6** | Examples (`bun-security/20-control`, `bun-auth/04-security`, `bun-ui/security`), a playground timeout short enough to watch, the three READMEs, `guides/security.md` and its parsed table | The examples run | 1 day |

PR-IT2 and PR-IT3 can be built at the same time, and so can PR-IT4 once PR-IT1's
contract is merged.

**Gate for each:** `bun scripts/typecheck.ts`; in each touched package
`bun run lint`, `bun run format:check` and `bun run test`, plus
`bun test --randomize` with a new seed; `bun scripts/consumer-check.ts` where
public types change; the affected examples. A change to bun-security's routes
also runs `bun run gen:client` in bun-ui and commits the result in the same PR.

## 13. Not proven, and bugs found

**Not proven:**

- [U] Lists with virtual scrolling, if any are added, after a page is put back.
  The spike used a small page, not the whole security UI.
- [U] Safari and Firefox. Only Chrome was tested.
- [I] The 10 s pass is cheap: one indexed read for each instance. Not measured.

**Bugs found while planning, not fixed here:**

- The HTTP routes and the live WebSocket check the caller separately. PR-IT0
  joins them, ahead of the rest.
- **A break-glass session is dropped by a `401 step_up_required`** [M]:
  `bun-ui/app/security/api/client.ts:75` forgets the session on any 401.

## 14. Decisions

The user's, 2026-12-05:

1. **Signing out ends the person's whole sign-in**, not only their access to
   the security admin. They are signed out of every page that shares it, so an
   unattended computer is fully closed.
2. **The names in [§11](#11-names-and-http-contract) are approved.**
3. **Build it now**, in the order of [§12](#12-pull-requests).
