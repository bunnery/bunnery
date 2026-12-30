/**
 * The bundle budgets, one row per UI: each UI's real app is built exactly as
 * `scripts/build.ts` builds it (the kit's `buildAssets` over `app/<ui>/`),
 * and the test fails when its entry module, or any other chunk, grows past
 * the row's limits. The entry is what every page load pays for before the
 * first screen can render; a chunk is what opening one screen costs.
 *
 * To raise one deliberately: run `bun scripts/build.ts --ui <ui> --out <tmp dir>`,
 * which prints every file's size and gzipped size, set the limit about 10%
 * above the new figure, update the row's measurements, and say in the change
 * why the bundle grew. Never raise one only to make this test pass. A new UI
 * adds a row from its first build.
 */
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { buildAssets, uiEntry, uiMountEntry } from "../lib/kit/assets";

/** One UI's limits, in bytes. */
interface BundleBudget {
  /** The entry module (`manifest.entry.js`), minified. */
  entryBytes: number;
  /** The entry module gzipped (`Bun.gzipSync`, default level). */
  entryGzipBytes: number;
  /** Any other JavaScript file of the build (a lazy screen or a shared chunk), minified. */
  chunkBytes: number;
  /** Any other JavaScript file, gzipped. */
  chunkGzipBytes: number;
  /** Whether the build must split off at least one lazy chunk. */
  lazy: boolean;
  /** A served page's language chunk, minified, when its row is its own. Default: {@link LOCALE_CHUNK_BUDGET}'s. */
  localeChunkBytes?: number;
  /** The same, gzipped. */
  localeChunkGzipBytes?: number;
}

/**
 * Byte limits per UI, each about 10% above what the build measured when it
 * was set.
 *
 * **jobs**
 * - Entry, raised 2026-09-21 (Bun 1.4.3): measured 316.4 KiB (101.6 KiB
 *   gzipped), leaving 0.4 KiB of gzipped room under the old 320 / 102 KiB.
 *   Why it grew: the UI-updates round added the Workers screens, worker
 *   control, the time-range model and picker, the analytics client and the
 *   contract's new constants. Every new screen and section went into a lazy
 *   chunk; what reached the entry is the shared code the Overview and the
 *   layout need at first paint (nav entries, the range picker and its URL
 *   state, the contract's constant arrays). The user decided to raise it
 *   rather than move the Overview's range control and queue table out of the
 *   entry.
 * - Chunks, raised 2026-10-27 (the AD (f) F2 migration): the API docs chunk
 *   is the package's screens now (`@bunnery/ui/docs/embed`),
 *   measured 92.0 KiB (29.9 KiB gzipped), up from 66.7 KiB (21.2 KiB
 *   gzipped) on 2026-09-21. Why it grew: the package's screens bundled the
 *   package's own copies of the shared components (Card, Dialog, JsonView,
 *   …), which the entry chunk also carried. The kit (BU-4, 2026-11-10) made
 *   them one copy (`app/kit/`): the largest chunk went from 93.7 KiB
 *   (30.4 KiB gzipped) to 76.4 KiB (24.7 KiB gzipped), the entry from
 *   330.0 to 329.9 KiB (106.5 to 106.5 KiB gzipped); the limits stay.
 *
 * **docs**
 * - Set 2026-10-27 (Bun 1.4.4): measured 330.8 KiB (103.2 KiB gzipped) —
 *   React 19, TanStack Query, the two references and their components, all
 *   in one entry (there is no lazy split: which reference renders depends on
 *   the document, known only after it loads). A split chunk, if one ever
 *   appears, is held to 120 / 40 KiB. With the kit (BU-4, 2026-11-10): 339.6
 *   to 339.9 KiB (106.1 to 106.2 KiB gzipped), the bindings that hand the
 *   kit's components the viewer's `isApiError` and query reset.
 *
 * **security**
 * - Set 2026-11-17 (PR-U1, Bun 1.4.5-canary.1): entry measured 296.8 KiB
 *   (95.1 KiB gzipped) — React 19, TanStack Query, @bunnery/client's typed client
 *   and SSE stream, the frame, the scope picker and the Overview; the API
 *   reference (the docs viewer's screens) is a lazy chunk, the largest at
 *   54.8 KiB (18.8 KiB gzipped). Later screens (U2–U5) go in lazy chunks.
 *   With PR-U3 (2026-11-18): entry 306.4 KiB (98.1 KiB gzipped), the
 *   largest chunk the reference at 45.7 KiB; the bans, lists and events
 *   screens are lazy chunks of 7 to 22 KiB. The limits stay.
 * - Entry, raised 2026-12-02 (the layout PR 2, Bun 1.4.5-canary.1):
 *   measured 327.3 KiB (105.5 KiB gzipped), up from 323.8 KiB (104.0 KiB
 *   gzipped) on develop b910a389, past the old 327 / 105 KiB. Why it grew:
 *   the kit's frame (the nav rail and drawer: `AppNav`, its two hooks and
 *   the frame's icons) and the security UI's section icons, all drawn at
 *   first paint. Each UI carries only its own icons. The jobs entry grew
 *   the same way, 333.6 to 337.0 KiB (107.9 to 109.3 KiB gzipped), within
 *   its limits.
 * - Entry, raised 2026-12-05 (PR-IT5, the idle timeout, Bun
 *   1.4.5-canary.1+862278db7): measured 355.0 KiB (114.5 KiB gzipped), up
 *   from 332.1 KiB (107.0 KiB gzipped) on develop 54bfa935. Why it grew:
 *   the kit's idle guard (the tracker, the warning, the lock and signed-out
 *   screens, `app/kit/idle/`) and the UI's binding of it
 *   (`app/security/session/`) wrap the whole app, so they are drawn before
 *   any screen and cannot be a lazy chunk; the Sessions screen is one. The
 *   kit Dialog's leaving transition added 0.7 KiB to the jobs entry too
 *   (339.5 to 340.2 KiB), within its limits.
 *
 * **Every UI, raised 2026-12-24 (the localisation core, Bun 1.5.0+9749a871a)**
 * - Measured against develop d7b8e15d: jobs 344.1 to 358.2 KiB (111.2 to
 *   116.6 KiB gzipped), security 358.9 to 372.7 KiB (115.3 to 120.6 KiB
 *   gzipped), docs 347.7 to 361.3 KiB (108.3 to 113.7 KiB gzipped). Why
 *   they grew: the kit's language provider wraps every UI before its first
 *   screen, so it cannot be a lazy chunk: the ICU message parser and
 *   translator (plural, select, number and date arguments, tags, the bidi
 *   isolation of values in right-to-left languages), the `Intl`
 *   formatters, locale negotiation and the provider itself, 13.0 KiB
 *   minified (5.3 KiB gzipped) measured alone. No message is translated
 *   yet; later changes move each UI's own formatters onto the kit's. The
 *   limits are set a little above the new figures (jobs 365 / 120 KiB,
 *   security 380 / 123 KiB, docs 370 / 117 KiB).
 * - Raised again 2026-12-24 (Bun 1.5.0+9749a871a), **security** only, for
 *   the options every UI shares, which the served page checks and draws
 *   before its first screen (the brand, the sections it turns off, the
 *   theme's colours, the `unauthorized` and `csrfHeader` checks, the
 *   encryption option's lazy loader): 380.8 KiB on the combined O4 to O8
 *   tree (6915c04d), past 380 KiB. The limit is set a little above
 *   (384 KiB; 123 KiB gzipped unchanged).
 * - Raised again 2026-12-25 (Bun 1.5.0+9749a871a), **jobs** and the
 *   **security** gzip, as the shared parts' own text moved onto messages
 *   (the pager, the error views, the JSON viewer and editor, the copy
 *   button, the range picker, the charts' tables, the toasts and the idle
 *   timeout's screens): their English and the message calls sit in the
 *   entry, which every first screen needs. Measured: jobs 364.8 to 368.4
 *   KiB (118.9 to 120.1 KiB gzipped), security 379.9 to 383.6 KiB (122.8 to
 *   124.3 KiB gzipped). The jobs row also holds the jobs screens' own move
 *   onto messages, which grows the same entry (about 373 / 121.5 KiB for
 *   both): jobs 374 / 122 KiB, security 384 / 125 KiB.
 * - Its language chunks: security's en-XA 10.5 / 3.0 KiB and ar-XB 6.6 /
 *   2.2 KiB with the kit's text and its own screens' (row 22 / 5 KiB, set
 *   for its CAPTCHA screens' text); jobs' en-XA 5.7 / 1.9 KiB, whose row
 *   (140 / 27 KiB) is set for its screens' text.
 * - Raised again 2026-12-25 (Bun 1.5.0+9749a871a), **docs**, as the docs
 *   viewer's own text moved onto messages (311 messages: the HTTP and
 *   WebSocket references, the try-it panel, the schema tree and the words
 *   the models write). The English was already in the entry; what it adds
 *   is each message's key, in its catalogue and at its call, about 30
 *   bytes a message. Measured: the entry 365.9 to 378.4 KiB (115.5 to 119.5
 *   KiB gzipped), row 381 / 121 KiB; its language chunks en-XA 2.5 to 32.9
 *   KiB (1.1 to 7.4 KiB gzipped) and ar-XB 1.7 to 21.2 KiB (0.8 to 5.7 KiB
 *   gzipped), a row of its own at 35 / 8 KiB (a chunk loads only for the
 *   language picked).
 *
 * **jobs, raised 2026-12-24 (its first half on messages, Bun 1.5.0+9749a871a)**
 * - The frame, the overview, the queues, the queue panels, the job screen
 *   and the events screen read their text from messages. The entry measured
 *   364.3 KiB (118.8 KiB gzipped) before and 368.7 KiB (119.9 KiB gzipped)
 *   after: the overview and the frame are drawn before any lazy screen, so
 *   their catalogues and the calls that read them sit in the entry. The
 *   kit's own text moves onto messages beside it and adds its English to
 *   every UI's entry too: one raise covers both, to 374 / 122 KiB (about
 *   373 / 121.5 KiB measured with both). With the second half on messages
 *   too, the jobs entry alone measured 369.4 KiB (120.3 KiB gzipped).
 */
const BUNDLE_BUDGETS: Readonly<Record<string, BundleBudget>> = {
  jobs: {
    // The entry with the worker-runtime screens' text and every screen on
    // messages: 374.2 KiB (121.9 KiB gzipped), measured 2026-12-25 on Bun 1.5.0+9749a871a;
    // 377.1 KiB (123.0 KiB gzipped) with the side menu, the sign-in errors and
    // the live status line on messages, measured the same day on the same Bun:
    // raised to 378 / 124 KiB, the maintainer's decision, 2026-12-25.
    entryBytes: 378 * 1024,
    entryGzipBytes: 124 * 1024,
    chunkBytes: 101 * 1024,
    chunkGzipBytes: 33 * 1024,
    lazy: true,
    // Its language chunks: en-XA 285.0 KiB (52.9 KiB gzipped), measured 2026-12-25 on Bun 1.5.0+9749a871a;
    // 291.7 KiB (54.5 KiB gzipped) with each error code's heading translated
    // (`app/jobs/problems.ts`), measured the same day on the same Bun: raised
    // from 288 to 293 KiB, the maintainer's decision, 2026-12-25; en-XA
    // 295.2 KiB (55.2 KiB gzipped) with the live status line on messages,
    // measured the same day on the same Bun: raised to 297 KiB, the
    // maintainer's decision, 2026-12-25; en-XA 303.8 KiB (56.9 KiB gzipped)
    // with the remote-worker, container and provider screens' text on
    // messages, and 305.1 KiB (57.1 KiB gzipped) with the remote runner's
    // too, measured 2026-12-25 on Bun 1.5.0+9749a871a: raised to 307 / 58 KiB
    // for both, the maintainer's decision, 2026-12-25; en-XA 307.5 KiB (57.7
    // KiB gzipped) with a summoner's isolation (the 8 `jobs.isolation.*`
    // messages), measured the same day on the same Bun: raised to 308 KiB,
    // gzip kept at 58, the maintainer's decision, 2026-12-25. A provider's
    // declared isolation (the provider-isolation messages) took en-XA from
    // 306.9 to 309.3 KiB (57.9 KiB gzipped), measured 2026-12-26 on Bun
    // 1.5.0+9749a871a: raised to 310 KiB, gzip kept at 58, the maintainer's
    // decision, 2026-12-26.
    // 2026-12-29: +1,320 B / +236 B gzipped for the summon at-capacity
    // messages (maintainer's decision). en-XA measured 310.6 KiB (58.2 KiB
    // gzipped) on Bun 1.5.0+9749a871a: raised to 312 / 59 KiB.
    localeChunkBytes: 312 * 1024,
    localeChunkGzipBytes: 59 * 1024,
  },
  security: {
    // The entry with every screen on messages, CAPTCHA, Partners, operator
    // names and the shared options: 387.7 KiB (125.0 KiB gzipped), measured
    // 2026-12-25 on Bun 1.5.0+9749a871a, with the step-up notice's dialog and
    // the step-up itself loaded on demand and the view of a host's query
    // client left to the mount (395.0 / 127.4 KiB before). Raised to 391 KiB
    // for the kit's readable error code line, a failed submit's focus on the
    // first invalid field and the phone header's wrapping title: 390.8 KiB
    // (126.5 KiB gzipped), measured 2026-12-25 on Bun 1.5.0+9749a871a, up
    // 848 B (213 B gzipped) from 389.95 KiB. 392.5 KiB (127.1 KiB gzipped,
    // 401,892 / 130,117 B), measured 2026-12-30 on Bun 1.5.0+9749a871a on the combined base before the typing (wip/combined-5-public-tip f52afe0f5): raised to 393 / 128 KiB, the maintainer's decision, 2026-12-30.
    // 394.7 KiB (127.85 KiB gzipped, 404,153 / 130,918 B) with the strict
    // typing: JSON answers and live events read field by field
    // (`app/security/json.ts`), errors read with `readError`, measured 2026-12-30 on Bun 1.5.0+9749a871a:
    // raised to 395 KiB, the maintainer's decision, 2026-12-30. Bun 1.4.2, the users' floor, builds the same tree to 394.8 KiB
    // (128.6 KiB gzipped): gzip raised to 129 KiB so the row holds on both.
    entryBytes: 395 * 1024,
    entryGzipBytes: 129 * 1024,
    chunkBytes: 61 * 1024,
    chunkGzipBytes: 21 * 1024,
    lazy: true,
    // Its language chunks with every screen's text on messages: en-XA
    // 264.2 KiB (49.2 KiB gzipped), ar-XB 172.9 KiB (37.7 KiB gzipped),
    // measured 2026-12-25 on Bun 1.5.0+9749a871a; en-XA 267.0 KiB (49.8 KiB
    // gzipped) with each problem code's heading translated
    // (`app/security/problems.ts`), measured the same day on the same Bun:
    // raised from 266 to 268 KiB, the maintainer's decision, 2026-12-25.
    // en-XA 268.0 KiB (49.9 KiB gzipped) with the screens' loading labels
    // on messages (`app/security/loadingText.ts`), measured 2026-12-25 on
    // Bun 1.5.0+9749a871a: raised from 268 to 270 KiB, gzip kept at 50, the
    // maintainer's decision, 2026-12-25. en-XA 268.7 KiB (50.05 KiB
    // gzipped) with a CAPTCHA ban's route profiles on messages, measured
    // 2026-12-25 on Bun 1.5.0+9749a871a: gzip raised from 50 to 51 KiB,
    // bytes kept at 270, the maintainer's decision, 2026-12-25. en-XA
    // 270.1 KiB (50.2 KiB gzipped), measured 2026-12-30 on Bun 1.5.0+9749a871a on the combined base before the typing (wip/combined-5-public-tip f52afe0f5): raised to 271 KiB, gzip kept at 51, the maintainer's decision, 2026-12-30.
    localeChunkBytes: 271 * 1024,
    localeChunkGzipBytes: 51 * 1024,
  },
  docs: {
    // The entry: 381.2 KiB (120.4 KiB gzipped) with `machineTranslation`,
    // measured 2026-12-25 on Bun 1.5.0+9749a871a: raised from 381 to 382 KiB,
    // the maintainer's decision, 2026-12-25. With `encryption`, 382.3 KiB
    // (120.8 KiB gzipped), the same day on the same Bun: the encryption
    // loader (which refuses to send when its chunk fails to load) and Bun's
    // chunk-loading runtime, which the entry needed for the first time; the
    // encryption itself is a lazy chunk of 8.3 KiB (3.8 KiB gzipped). Raised
    // to 383 KiB, gzip kept at 121, the maintainer's decision, 2026-12-25.
    // Raised to 384 / 122 KiB for the kit's readable error code line and a
    // failed submit's focus on the first invalid field, with every UI's
    // `encryption` option and the step-up page moving into the kit beside
    // them: 383.4 KiB (121.17 KiB gzipped, 392,621 B), measured 2026-12-26
    // on Bun 1.5.0+9749a871a, the maintainer's decision, 2026-12-26.
    // 384.3 KiB (121.4 KiB gzipped, 393,561 / 124,320 B), measured 2026-12-30 on Bun 1.5.0+9749a871a on the combined base before the typing (wip/combined-5-public-tip f52afe0f5): raised to 385 KiB, gzip kept at 122, the maintainer's decision, 2026-12-30.
    // 387.1 KiB (122.3 KiB gzipped, 396,437 / 125,208 B) with the strict
    // typing: the viewer's documents and answers read as JSON values, the
    // kit's readers, measured 2026-12-30 on Bun 1.5.0+9749a871a: raised to 388 / 123 KiB, the
    // maintainer's decision, 2026-12-30. Bun 1.4.2, the users' floor, builds the same tree to 387.2 KiB (123.1 KiB
    // gzipped): gzip raised to 124 KiB so the row holds on both.
    entryBytes: 388 * 1024,
    entryGzipBytes: 124 * 1024,
    chunkBytes: 120 * 1024,
    chunkGzipBytes: 40 * 1024,
    lazy: false,
    localeChunkBytes: 35 * 1024,
    localeChunkGzipBytes: 8 * 1024,
  },
  // The sign-in pages with the core password pages, measured at 286.3 KiB
  // (90.5 KiB gzipped) for the entry and 20.6 KiB (7.4 KiB gzipped) for
  // the largest chunk; the limits are those plus 10%. No TanStack Query:
  // the pages call better-auth through the typed client alone. With the
  // two-factor prompt, the entry measured 297.2 KiB (95.2 KiB gzipped),
  // within the limits; the authenticator setup and its QR encoder are a
  // lazy chunk of 10.2 KiB (4.4 KiB gzipped). With the passwordless and
  // social ways in, the entry measured 306.9 KiB (97.5 KiB gzipped), and
  // 312.4 KiB (98.9 KiB gzipped) with the account pages, loaded on demand
  // but with their English in the entry. The CAPTCHA's gate and the forms'
  // slot for its widget took it to 315.6 KiB (100.1 KiB gzipped), raised
  // deliberately; the widgets and their solving load only when a request
  // needs a token, each provider a chunk of its own. A message for each of
  // better-auth's error codes took it to 318.0 KiB (100.9 KiB gzipped),
  // measured 2026-12-25 on Bun 1.5.0+9749a871a: raised to 320 / 102 KiB,
  // the maintainer's decision, 2026-12-25. The pages' `encryption` option,
  // "Confirm it's you" (the step-up page in the kit) and the kit's error code
  // line and failed-submit focus took it to 319.6 KiB (102.05 KiB gzipped,
  // 327,227 B), measured 2026-12-26 on Bun 1.5.0+9749a871a: gzip raised to
  // 103 KiB, the maintainer's decision, 2026-12-26. The entry 321.1 KiB
  // (102.2 KiB gzipped, 328,803 / 104,687 B) and the validation chunk
  // 24.5 KiB (8.3 KiB gzipped, 25,127 / 8,523 B), measured 2026-12-30 on Bun 1.5.0+9749a871a on the combined base before the typing (wip/combined-5-public-tip f52afe0f5): raised to 322 KiB (gzip kept at 103) and 25 KiB (gzip kept at 9), the
  // maintainer's decision, 2026-12-30.
  // The entry 325.8 KiB (103.8 KiB gzipped, 333,597 / 106,304 B) with the
  // strict typing: the kit's passkey options read field by field
  // (`app/kit/webauthn`, about 2.8 KB), the step-up answers' readers, measured 2026-12-30 on Bun 1.5.0+9749a871a:
  // raised to 326 / 104 KiB, the maintainer's decision, 2026-12-30. Bun 1.4.2, the users' floor, builds the same tree to 325.8 KiB
  // (104.1 KiB gzipped): gzip raised to 105 KiB so the row holds on both.
  // With the keyed validation messages and the issue rules (a field's
  // `keyword`, `key` and `params`, worded in the reader's language), the
  // entry 327.4 KiB (104.5 KiB gzipped) and the validation chunk 29.0 KiB
  // (9.7 KiB gzipped), measured 2026-12-30 on Bun 1.5.0+9749a871a on the
  // combined tree; Bun 1.4.2 builds the entry to 327.5 KiB (104.8 KiB
  // gzipped) and the chunk the same: raised to 328 KiB (gzip kept at 105)
  // and 29.5 / 10 KiB, the larger figures, the maintainer's decision,
  // 2026-12-30.
  auth: {
    entryBytes: 328 * 1024,
    entryGzipBytes: 105 * 1024,
    chunkBytes: 29.5 * 1024,
    chunkGzipBytes: 10 * 1024,
    lazy: true,
    // Its own language row, off the shared one (40 / 7.5 KiB): en-XA
    // 40.3 KiB (7.6 KiB gzipped), measured 2026-12-25 on Bun
    // 1.5.0+9749a871a; 44.8 KiB (8.3 KiB gzipped) with a message for each
    // of better-auth's error codes, the same day on the same Bun: raised to
    // 46 / 9 KiB, the maintainer's decision, 2026-12-25; 50.2 KiB (9.0 KiB
    // gzipped, 51,440 / 9,264 bytes) with "Confirm it's you" at /confirm,
    // the kit's 45 step-up texts and 6 of the pages' own, the same day on
    // the same Bun: raised to 51 / 9.25 KiB, the maintainer's decision,
    // 2026-12-25.
    localeChunkBytes: 51 * 1024,
    localeChunkGzipBytes: 9.25 * 1024,
  },
};

/**
 * Each language chunk of a UI (`locale.<tag>-<hash>.js`: one built-in
 * language's messages, the kit's and the UI's merged), a row of its own:
 * loaded only by a page shown in that language, beside the entry. Set
 * 2026-12-24 (Bun 1.5.0+9749a871a) when the chunks first shipped, holding
 * the kit's few messages and the pseudo-locales (under 0.2 KiB each). The
 * screens' text moves onto messages one UI at a time, and each of those
 * changes raises this row by its measured cost, as the entries' rows are
 * raised. Raised 2026-12-24 (Bun 1.5.0+9749a871a) for the security UI's
 * CAPTCHA screens, the first of its screens on messages (about 150): its
 * `en-XA` chunk measured 20.3 KiB (4.4 KiB gzipped), `ar-XB` 12.5 KiB (3.3
 * KiB), so 22 / 5 KiB. Raised again the same day for the sign-in pages, the
 * first UI whose screens are all on messages: its en-XA chunk measured 16.1
 * KiB (3.5 KiB gzipped) with the core password pages, and 23.0 KiB (4.6 KiB
 * gzipped) with the two-factor pages (25.7 KiB, 5.0 KiB gzipped, with the
 * passwordless pages), and 36.2 KiB (6.8 KiB gzipped) with the account
 * pages, so about 10% above that.
 */
const LOCALE_CHUNK_BUDGET = {
  /** A chunk, minified. */
  chunkBytes: 40 * 1024,
  /** A chunk, gzipped. */
  chunkGzipBytes: 7.5 * 1024,
} as const;

/** Formats bytes as KiB with one decimal, for failure messages. */
function kib(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

for (const [ui, budget] of Object.entries(BUNDLE_BUDGETS)) {
  const assets = await buildAssets({ entry: uiEntry(ui) });
  const entry = assets.files.get(assets.entry.js)!;
  // The language chunks have a row of their own, below.
  const localeFiles = new Set(Object.values(assets.locales ?? {}));
  const chunks = [...assets.files.values()].filter(
    (file) =>
      file.name.endsWith(".js") &&
      file.name !== assets.entry.js &&
      !localeFiles.has(file.name),
  );

  describe(`the ${ui} bundle budget`, () => {
    it(
      budget.lazy
        ? "builds an entry and at least one lazy chunk"
        : "builds an entry module",
      () => {
        expect(entry).toBeDefined();
        if (budget.lazy) {
          expect(chunks.length).toBeGreaterThan(0);
        }
      },
    );

    it(`keeps the entry module within ${kib(budget.entryBytes)} (${kib(budget.entryGzipBytes)} gzipped)`, () => {
      const gzip = Bun.gzipSync(entry.body).byteLength;
      // Compared as text, so a failure names the file and both sizes.
      const measured = `${entry.name}: ${kib(entry.size)}, gzip ${kib(gzip)}`;
      expect(
        entry.size <= budget.entryBytes && gzip <= budget.entryGzipBytes
          ? "within budget"
          : measured,
      ).toBe("within budget");
    });

    const localeBytes =
      budget.localeChunkBytes ?? LOCALE_CHUNK_BUDGET.chunkBytes;
    const localeGzipBytes =
      budget.localeChunkGzipBytes ?? LOCALE_CHUNK_BUDGET.chunkGzipBytes;
    it(`keeps each language chunk within ${kib(localeBytes)} (${kib(localeGzipBytes)} gzipped), and English in the entry`, () => {
      const names = Object.values(assets.locales ?? {});
      // The pseudo-locales are built for every UI, so there is always one.
      expect(names.length).toBeGreaterThan(0);
      const over = names
        .map((name) => assets.files.get(name)!)
        .map((file) => ({
          name: file.name,
          size: file.size,
          gzip: Bun.gzipSync(file.body).byteLength,
        }))
        .filter(
          (file) => file.size > localeBytes || file.gzip > localeGzipBytes,
        )
        .map(
          (file) => `${file.name}: ${kib(file.size)}, gzip ${kib(file.gzip)}`,
        );
      expect(over).toEqual([]);
      expect(Object.keys(assets.locales ?? {})).not.toContain("en");
    });

    it(`keeps every other chunk within ${kib(budget.chunkBytes)} (${kib(budget.chunkGzipBytes)} gzipped)`, () => {
      // The language chunks have their row above.
      const languages = new Set(Object.values(assets.locales ?? {}));
      const over = chunks
        .filter((file) => !languages.has(file.name))
        .map((file) => ({
          name: file.name,
          size: file.size,
          gzip: Bun.gzipSync(file.body).byteLength,
        }))
        .filter(
          (file) =>
            file.size > budget.chunkBytes || file.gzip > budget.chunkGzipBytes,
        )
        .map(
          (file) => `${file.name}: ${kib(file.size)}, gzip ${kib(file.gzip)}`,
        );
      expect(over).toEqual([]);
    });
  });
}

/**
 * The security UI's step-up page (#937), a row of its own: a page opened in
 * a popup, which loads the entry and then only this chunk (no frame, no
 * `/meta`, no live stream). It must stay out of the entry, so the rest of
 * the app never pays for it, and stay small. Found by a sentence only the
 * page carries. Set 2026-12-02 (Bun 1.4.5-canary.1), about 10% above what
 * was measured: 8.1 KiB (3.1 KiB gzipped), the page, its wording and its
 * handler client; the kit's form pieces come from the entry. 9.8 KiB
 * (3.7 KiB gzipped, 10,076 / 3,773 bytes) measured 2026-12-25 on Bun
 * 1.5.0+9749a871a once the page moved into the kit, shared with the
 * sign-in pages' /confirm: its in-page mode, its frame seam and two texts,
 * about 880 bytes: raised to 10 / 3.75 KiB, the maintainer's decision,
 * 2026-12-25. 10.7 KiB (4.0 KiB gzipped, 10,951 / 4,093 bytes) with the
 * strict typing, the handler's answers read field by field instead of cast
 * (about 0.7 KB), measured 2026-12-30 on Bun 1.5.0+9749a871a: raised to 11 / 4.25 KiB,
 * the maintainer's decision, 2026-12-30.
 */
const STEP_UP_PAGE_BUDGET = {
  /** The chunk, minified. */
  chunkBytes: 11 * 1024,
  /** The chunk, gzipped. */
  chunkGzipBytes: 4.25 * 1024,
} as const;

/** A sentence only the step-up page's code carries. */
const STEP_UP_PAGE_MARKER = "That code isn't right, or it has expired";

const stepUpAssets = await buildAssets({ entry: uiEntry("security") });
/** The security build's scripts carrying the step-up page's marker. */
const holdingStepUp = [...stepUpAssets.files.values()].filter(
  (file) =>
    file.name.endsWith(".js") &&
    new TextDecoder().decode(file.body).includes(STEP_UP_PAGE_MARKER),
);

describe("the security step-up page's chunk", () => {
  const assets = stepUpAssets;
  const holding = holdingStepUp;

  it("is one lazy chunk, not in the entry", () => {
    expect(holding.map((file) => file.name === assets.entry.js)).toEqual([
      false,
    ]);
  });

  it(`stays within ${kib(STEP_UP_PAGE_BUDGET.chunkBytes)} (${kib(STEP_UP_PAGE_BUDGET.chunkGzipBytes)} gzipped)`, () => {
    const over = holding
      .map((file) => ({
        name: file.name,
        size: file.size,
        gzip: Bun.gzipSync(file.body).byteLength,
      }))
      .filter(
        (file) =>
          file.size > STEP_UP_PAGE_BUDGET.chunkBytes ||
          file.gzip > STEP_UP_PAGE_BUDGET.chunkGzipBytes,
      )
      .map((file) => `${file.name}: ${kib(file.size)}, gzip ${kib(file.gzip)}`);
    expect(over).toEqual([]);
  });
});

describe("the budget rows", () => {
  it("name every UI with an app entry (`app/<ui>/main.tsx`)", () => {
    const uis = [
      ...new Bun.Glob("*/main.tsx").scanSync({
        cwd: join(import.meta.dir, "..", "app"),
      }),
    ]
      .map((path) => path.split("/")[0])
      .sort();
    expect(uis).toEqual(["auth", "docs", "jobs", "security"]);
    expect(Object.keys(BUNDLE_BUDGETS).sort()).toEqual(uis);
  });
});

/**
 * The mount modules' limits (embedding.md §3), one row per UI: each UI's
 * `app/<ui>/mount.tsx` built as `scripts/build.ts` builds it, React bundled
 * in. Set 2026-11-19 (EM-3, Bun 1.4.5-canary.1), about 10% above what was
 * measured, with the same rule for raising one as the page rows:
 *
 * - **jobs**: entry 236.3 KiB (75.9 KiB gzipped), smaller than the page's
 *   since React went to a shared chunk, the largest at 97.7 KiB (33.1 KiB
 *   gzipped); 48 chunks.
 * - **security**: entry 248.0 KiB (80.5 KiB gzipped), the largest chunk
 *   73.8 KiB (24.1 KiB gzipped); 86 chunks.
 * - **docs**: one module, 344.2 KiB (107.9 KiB gzipped), as the page's.
 *
 * Raised 2026-12-05 (PR-IT5): **security**'s entry measured 275.9 KiB
 * (90.1 KiB gzipped) and its largest chunk 82.6 KiB (27.4 KiB gzipped),
 * past 273 / 89 and 82 / 27 KiB: the idle guard wraps the mounted app as it
 * does the page's (the page row says why it cannot be lazy).
 *
 * Added 2026-12-23 (Bun 1.5.0, #1219): **idle**, the idle timeout over a
 * host's page (`@bunnery/ui/idle/mount`), one module of 236.6 KiB (74.8 KiB
 * gzipped), nearly all of it React and ReactDOM: the guard, the popup and
 * the lock screen show at once, so nothing is lazy.
 *
 * Raised 2026-12-24 (Bun 1.5.0): **jobs** gzip 84 → 85 KiB. With the sign-in
 * pages' server, the moved localisation core and the embeds' shared app
 * source on develop together, the jobs mount module measured 259.1 KiB
 * (84.1 KiB gzipped), 0.1 KiB over; nothing in it is new code of its own.
 * The message checks, now @bunnery/i18n's, then also checked that a host's
 * translation has the plural categories its language uses (+0.4 KiB, 86
 * bytes gzipped), inside the same row.
 *
 * Raised again 2026-12-24 (Bun 1.5.0+9749a871a), **jobs** and **security**, for
 * the options every UI shares: a mount checks `unauthorized` and
 * `csrfHeader` as the servers do, draws the `brand` (its logo, its dark
 * logo, its link) in the `"full"` and `"tabs"` shells and on the idle lock
 * screen, and hides the sections `sections` turns off with a "not available
 * here" screen. Each is drawn or checked before the first screen, so none
 * can be a lazy chunk. Measured against develop 699191b4: jobs 258.8 to
 * 262.4 KiB (83.9 to 85.2 KiB gzipped), security 295.1 to 302.1 KiB (96.5
 * to 99.0 KiB gzipped), past 260 / 85 and 300 / 97 KiB. The limits are set
 * a little above (jobs 268 / 88 KiB, security 308 / 102 KiB).
 *
 * Raised again 2026-12-24 (Bun 1.5.0+9749a871a), **jobs** only: the same
 * options as the served page (the brand, `sections`, the theme's colours,
 * the reset of the host's query cache on sign-out) add about 4.2 KiB to the
 * mount entry, which measured just past 268 KiB on the combined O4 to O8
 * tree (6915c04d). The limits are set a little above (272 / 90 KiB).
 *
 * Raised again 2026-12-25 (Bun 1.5.0+9749a871a), as the shared parts' own
 * text moved onto messages (the pager, the error views, the JSON viewer
 * and editor, the range picker, the charts' tables, the idle timeout's
 * screens). The bundler moved the kit's message code out of the jobs and
 * security entries into a shared chunk: jobs' entry 268.0 to 257.9 KiB and
 * its largest chunk to 120.8 / 41.0 KiB (row 122 / 42, which also holds the
 * jobs screens' own move); security's entry 305.6 to 298.7 KiB and its
 * largest chunk to 100.6 / 33.5 KiB (row 105 / 36, set for its CAPTCHA
 * screens). The docs viewer's entry, which keeps the code, 375.5 to 378.1
 * KiB (118.7 to 119.8 KiB gzipped): gzip row 121 KiB. The **idle**
 * timeout's mount took the language options every mount has, so its entry
 * carries the language provider, the options' checks and negotiation, and
 * the locale controller, which wrap the screens before the first render:
 * 256.4 to 263.9 KiB (82.2 to 84.7 KiB gzipped), past 261 / 83 KiB, set a
 * little above (268 / 87 KiB). Its language chunks (en-XA 5.0 / 1.5 KiB,
 * ar-XB 2.9 / 1.1 KiB) fit its chunk row. Raised again 2026-12-25 for
 * the **docs** viewer's own text on messages (each message's key, in its
 * catalogue and at its call): its entry 378.1 to 390.5 KiB (119.8 to 123.6
 * KiB gzipped), row 393 / 125 KiB.
 *
 * **jobs' largest chunk, raised 2026-12-24 (its first half on messages, Bun
 * 1.5.0+9749a871a)**, from 108 / 37 to 122 / 42 KiB. Measured against
 * 6915c04d: the shared chunk the mount entry loads grew from 106.8 to
 * 120.9 KiB (35.9 to 40.8 KiB gzipped) while the entry shrank from 268.5
 * to 258.6 KiB (87.0 to 83.9 KiB gzipped), +4.3 KiB together. The lazy
 * screens now read the kit's messages themselves, so Bun's splitting moves
 * @bunnery/i18n's formatter, parser and formats (about 9.5 KiB) from the
 * entry into that shared chunk; the overview's messages add 2.2 KiB to it.
 * With the second half on messages, 121.8 KiB (41.1 KiB gzipped). The
 * language chunks are not counted here: the page's row holds them.
 *
 * Raised 2026-12-24 (Bun 1.5.0+9749a871a): **security**'s chunk 90 / 30 →
 * 105 / 36 KiB. With the CAPTCHA screens (the policy tab a chunk of its
 * own, 28.3 KiB) the bundler moved shared code out of the entry, 295.8 →
 * 282.5 KiB, into its largest chunk, 88.6 → 103.0 KiB (29.3 → 34.4 KiB
 * gzipped): the two together grew 1.1 KiB.
 *
 * Added 2026-12-25 (Bun 1.5.0+9749a871a): **auth**, the sign-in pages over a
 * host's page (`@bunnery/ui/auth/mount`): the module measured 276.0 KiB
 * (86.7 KiB gzipped), smaller than the page's since React and the kit went
 * to a shared chunk of 47.9 KiB (17.4 KiB gzipped), the largest; the
 * account pages and the authenticator setup are chunks of their own as on
 * the page. The limits are 280 / 89 KiB and 50 / 19 KiB, about the headroom
 * of the other mounts' rows (the maintainer's decision, 2026-12-25).
 */
const MOUNT_BUDGETS: Readonly<Record<string, BundleBudget>> = {
  jobs: {
    entryBytes: 272 * 1024,
    entryGzipBytes: 90 * 1024,
    // The mount's shared chunk: 124.8 KiB (42.1 KiB gzipped), measured 2026-12-25 on Bun 1.5.0+9749a871a;
    // 126.4 KiB (42.8 KiB gzipped) with problems worded by code (the kit's
    // `describeProblems`), measured the same day on the same Bun: raised from
    // 126 to 127 KiB, the maintainer's decision, 2026-12-25; 127.1 KiB
    // (43.1 KiB gzipped) with the side menu on messages and server problems
    // marked in their language, measured the same day on the same Bun: raised
    // to 128 / 44 KiB, the maintainer's decision, 2026-12-25; 128.55 KiB
    // (43.38 KiB gzipped) with the console's live socket on connectJobsLive,
    // measured the same day on Bun 1.5.0+9749a871a: raised to 130 / 44 KiB,
    // the maintainer's decision, 2026-12-25; 130.3 KiB (44.0 KiB gzipped,
    // 133,471 / 45,068 B), measured 2026-12-30 on Bun 1.5.0+9749a871a on the combined base before the typing (wip/combined-5-public-tip f52afe0f5): raised to 131 / 45 KiB, the maintainer's decision, 2026-12-30.
    // 134.2 KiB (44.8 KiB gzipped, 137,436 / 45,892 B) with the strict
    // typing (the jobs app's JSON readers and its typed client's calls),
    // measured 2026-12-30 on Bun 1.5.0+9749a871a: raised to 135 KiB, gzip kept at 45, the
    // maintainer's decision, 2026-12-30. Bun 1.4.2, the users' floor, builds the same tree to 134.3 KiB (45.2
    // KiB gzipped): gzip raised to 46 KiB so the row holds on both.
    chunkBytes: 135 * 1024,
    chunkGzipBytes: 46 * 1024,
    lazy: true,
  },
  security: {
    entryBytes: 308 * 1024,
    entryGzipBytes: 102 * 1024,
    // The mount's own chunk: 113.2 KiB (37.6 KiB gzipped), measured
    // 2026-12-25 on Bun 1.5.0+9749a871a.
    chunkBytes: 115 * 1024,
    chunkGzipBytes: 38 * 1024,
    lazy: true,
  },
  docs: {
    // The mount module: 393.8 KiB (125.2 KiB gzipped), measured 2026-12-25 on Bun 1.5.0+9749a871a;
    // 395.3 KiB (125.7 KiB gzipped) with problems worded by code (the kit's
    // `describeProblems`), measured the same day on the same Bun: raised from
    // 395 to 396 KiB, the maintainer's decision, 2026-12-25.
    entryBytes: 396 * 1024,
    entryGzipBytes: 126 * 1024,
    chunkBytes: 120 * 1024,
    chunkGzipBytes: 40 * 1024,
    lazy: false,
  },
  // The sign-in pages' mount: its shared chunk measured 47.9 KiB (17.4 KiB
  // gzipped), and 50.0 KiB (18.4 KiB gzipped) with the CAPTCHA's gate,
  // raised deliberately; 52.3 KiB (19.1 KiB gzipped) with a message for
  // each of better-auth's error codes, measured 2026-12-25 on Bun
  // 1.5.0+9749a871a: raised to 54 / 20 KiB, the maintainer's decision,
  // 2026-12-25.
  auth: {
    // The mount module: 281.7 KiB (88.8 KiB gzipped), measured 2026-12-25 on Bun 1.5.0+9749a871a;
    // 282.5 KiB (89.1 KiB gzipped) with every mount telling its host the
    // locale shown and its sections' names (`onLocaleChange`,
    // `onSectionLabels`, `sectionLabels()`; the report itself a chunk loaded
    // only when asked for), measured the same day on the same Bun: gzip
    // raised from 89 to 90 KiB, the maintainer's decision, 2026-12-25;
    // 283.8 KiB (89.5 KiB gzipped) with `machineTranslation`, measured the
    // same day on the same Bun: raised from 283 to 284 KiB, the maintainer's
    // decision, 2026-12-25. The module 284.4 KiB (89.8 KiB gzipped,
    // 291,181 / 91,985 B) and its shared chunk 54.5 KiB (19.9 KiB gzipped,
    // 55,790 / 20,410 B), measured 2026-12-30 on Bun 1.5.0+9749a871a on the combined base before the typing (wip/combined-5-public-tip f52afe0f5): raised to 285 KiB (gzip kept at 90) and 55 KiB (gzip kept at 20), the
    // maintainer's decision, 2026-12-30.
    // The module 286.1 KiB (90.2 KiB gzipped, 293,007 / 92,399 B) and its
    // shared chunk 58.4 KiB (20.9 KiB gzipped, 59,824 / 21,420 B) with the
    // strict typing (the kit's passkey and step-up readers), measured 2026-12-30 on Bun 1.5.0+9749a871a:
    // raised to 287 / 91 KiB and 59 / 21 KiB, the maintainer's decision,
    // 2026-12-30. Bun 1.4.2, the users' floor, builds the same tree to a shared chunk of 58.4
    // KiB (21.0 KiB gzipped): its gzip raised to 22 KiB so the row holds on both.
    // With the keyed validation messages and the issue rules, its shared
    // chunk 59.8 KiB (21.5 KiB gzipped), measured 2026-12-30 on Bun
    // 1.5.0+9749a871a on the combined tree, and 59.8 KiB (21.6 KiB gzipped)
    // on Bun 1.4.2: raised to 60 KiB (gzip kept at 22), the maintainer's
    // decision, 2026-12-30.
    entryBytes: 287 * 1024,
    entryGzipBytes: 91 * 1024,
    chunkBytes: 60 * 1024,
    chunkGzipBytes: 22 * 1024,
    lazy: true,
  },
  idle: {
    // The mount module: 268.2 KiB (86.6 KiB gzipped) with
    // `machineTranslation`, measured 2026-12-25 on Bun 1.5.0+9749a871a:
    // raised from 268 to 269 KiB, the maintainer's decision, 2026-12-25.
    // 269.5 KiB (87.04 KiB gzipped, 275,974 / 89,129 B), measured 2026-12-30 on Bun 1.5.0+9749a871a on the combined base before the typing (wip/combined-5-public-tip f52afe0f5): raised to 270 / 88 KiB, the maintainer's decision, 2026-12-30.
    // 270.3 KiB (87.5 KiB gzipped, 276,829 / 89,611 B) with the strict
    // typing (the kit's readers), measured 2026-12-30 on Bun 1.5.0+9749a871a: raised to
    // 271 KiB, gzip kept at 88, the maintainer's decision, 2026-12-30.
    entryBytes: 271 * 1024,
    entryGzipBytes: 88 * 1024,
    chunkBytes: 20 * 1024,
    chunkGzipBytes: 8 * 1024,
    lazy: false,
  },
};

/**
 * The row of a mount's English: the UI's whole English messages, a chunk of
 * their own that a mount loads only with `machineTranslation: "ahead"`, to
 * ask for every message at once. Measured jobs 152.0 KiB (38.4 KiB
 * gzipped) and security 154.5 KiB (36.5 KiB gzipped) on Bun
 * 1.5.0+9749a871a: 156 / 40 KiB, the maintainer's decision, 2026-12-25.
 * On batch 3's parts jobs measured 158.2 KiB (40.3 KiB gzipped), the same
 * day on the same Bun: raised to 162 / 42 KiB, the maintainer's decision,
 * 2026-12-25. On batch 3's final tree, jobs 163.5 / 41.6 KiB, security
 * 156.9 / 37.0 measured on Bun 1.5.0+9749a871a: raised to 166 / 42 KiB, the
 * maintainer's decision, 2026-12-25. A provider's declared isolation (the
 * provider-isolation messages) took jobs to 164.8 KiB (42.02 KiB gzipped,
 * 43,025 B), measured 2026-12-26 on Bun 1.5.0+9749a871a: gzip raised to 43
 * KiB, raw kept at 166, the maintainer's decision, 2026-12-26. The other
 * chunk rows do not hold it.
 */
const ENGLISH_CHUNK_BUDGET = {
  /** The chunk, minified. */
  chunkBytes: 166 * 1024,
  /** The chunk, gzipped. */
  chunkGzipBytes: 43 * 1024,
} as const;

/** Whether `name` is a mount's English chunk (`english.gen-<hash>.js`), held to {@link ENGLISH_CHUNK_BUDGET}. */
function isEnglishChunk(name: string): boolean {
  return /^english\.gen-[a-z0-9]+\.js$/.test(name);
}

/** The English chunks among `chunks` over `row`, named with both sizes. */
function englishOver(
  chunks: readonly {
    name: string;
    size: number;
    body: Uint8Array<ArrayBuffer>;
  }[],
  row: { chunkBytes: number; chunkGzipBytes: number },
): string[] {
  return chunks
    .filter((file) => isEnglishChunk(file.name))
    .map((file) => ({
      name: file.name,
      size: file.size,
      gzip: Bun.gzipSync(file.body).byteLength,
    }))
    .filter(
      (file) => file.size > row.chunkBytes || file.gzip > row.chunkGzipBytes,
    )
    .map((file) => `${file.name}: ${kib(file.size)}, gzip ${kib(file.gzip)}`);
}

/** What in a build is over `budget`: its entry, then every other chunk, named with both sizes. */
function overBudget(
  assets: Awaited<ReturnType<typeof buildAssets>>,
  budget: BundleBudget,
): string[] {
  const over: string[] = [];
  // The language chunks are the page's, held to its language-chunk row;
  // a mount's English has its own row.
  const localeFiles = new Set(Object.values(assets.locales ?? {}));
  for (const file of assets.files.values()) {
    if (!file.name.endsWith(".js") || localeFiles.has(file.name)) continue;
    if (isEnglishChunk(file.name)) continue;
    const gzip = Bun.gzipSync(file.body).byteLength;
    const entry = file.name === assets.entry.js;
    const [bytes, gzipBytes] = entry
      ? [budget.entryBytes, budget.entryGzipBytes]
      : [budget.chunkBytes, budget.chunkGzipBytes];
    if (file.size > bytes || gzip > gzipBytes) {
      over.push(
        `${entry ? "entry " : ""}${file.name}: ${kib(file.size)}, gzip ${kib(gzip)}`,
      );
    }
  }
  return over;
}

for (const [ui, budget] of Object.entries(MOUNT_BUDGETS)) {
  const assets = await buildAssets({ entry: uiMountEntry(ui) });
  const chunks = [...assets.files.values()].filter(
    (file) => file.name.endsWith(".js") && file.name !== assets.entry.js,
  );

  describe(`the ${ui} mount module budget`, () => {
    it(`keeps the module within ${kib(budget.entryBytes)} and every chunk within ${kib(budget.chunkBytes)}`, () => {
      expect(assets.entry.js).toStartWith("mount-");
      if (budget.lazy) expect(chunks.length).toBeGreaterThan(0);
      expect(overBudget(assets, budget)).toEqual([]);
    });

    it(`keeps its English, a chunk of its own, within ${kib(ENGLISH_CHUNK_BUDGET.chunkBytes)} (${kib(ENGLISH_CHUNK_BUDGET.chunkGzipBytes)} gzipped)`, () => {
      expect(chunks.filter((file) => isEnglishChunk(file.name))).toHaveLength(
        1,
      );
      expect(englishOver(chunks, ENGLISH_CHUNK_BUDGET)).toEqual([]);
    });

    it("negative control: an English row 1 KiB wide names the English chunk", () => {
      expect(
        englishOver(chunks, { chunkBytes: 1024, chunkGzipBytes: 1024 }),
      ).toEqual([expect.stringMatching(/^english\.gen-[a-z0-9]+\.js: /)]);
    });

    it("negative control: a row 1 KiB wide names the module and its chunks", () => {
      const tight = {
        entryBytes: 1024,
        entryGzipBytes: 1024,
        chunkBytes: 1024,
        chunkGzipBytes: 1024,
        lazy: budget.lazy,
      };
      const over = overBudget(assets, tight);
      expect(over.filter((line) => line.startsWith("entry "))).toEqual([
        expect.stringMatching(new RegExp(`^entry ${assets.entry.js}: `)),
      ]);
      expect(over.length).toBeGreaterThan(budget.lazy ? 1 : 0);
    });
  });
}

describe("the mount budget rows", () => {
  it("name every UI with a mount entry (`app/<ui>/mount.tsx`)", () => {
    const uis = [
      ...new Bun.Glob("*/mount.tsx").scanSync({
        cwd: join(import.meta.dir, "..", "app"),
      }),
    ]
      .map((path) => path.split("/")[0])
      // The kit's `mount.tsx` is what every UI's builds on, not a UI.
      .filter((ui) => ui !== "kit")
      .sort();
    expect(uis).toEqual(["auth", "docs", "idle", "jobs", "security"]);
    expect(Object.keys(MOUNT_BUDGETS).sort()).toEqual(uis);
  });
});
