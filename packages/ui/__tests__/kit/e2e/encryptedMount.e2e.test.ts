/**
 * End-to-end, the mounted consoles' `encryptor` and `fetch` options in
 * headless Chrome (`Bun.WebView`), against a real `createJobsApi()` and a
 * real `createSecurityApi()`, each behind `encryptedRoute()`
 * (`encryptedHost.ts`):
 *
 * - **With `encryptor`**, each console works: its screens load, a queue is
 *   paused (a mutation, with its CSRF header), the security console's live
 *   stream is answered. Every request to an API carries an encrypted
 *   message, in its body or, without one, in its header, and every answer is
 *   encrypted: a queue's name that the console shows is in no body and no
 *   answer the page sent or received. The part the encryptor loads for the
 *   console is fetched at the first request, from a chunk of its own.
 * - **With `encryptor` and `fetch`**, the host's `fetch` is given the
 *   encrypted requests.
 * - **The jobs console's live socket**, with `encryptor`, against an API
 *   whose socket is encrypted: it offers `bun-jobs.v1.encrypted` alone, goes
 *   live, and every message both ways is binary, with neither the queue's
 *   name nor the protocol's words readable in it, also once a job is added.
 * - **Negative control, with neither**: the same servers refuse every API
 *   request with `415`, and the console shows no data.
 * - **The served pages with `encryption`**: each console's own page, served
 *   with the API's public key, loads its screens (the jobs console the
 *   queue's name, which only an opened answer holds), and every request
 *   the API was sent is encrypted. Negative control: the same page served
 *   without it sends plain requests, which the API refuses with `415`.
 *   Behind a decryptor that checks an audience, the page served with that
 *   `audience` loads its data; the same page served without it is refused.
 * - No CSP violation, no console error but the refusals'.
 * - **The recording's check**: a request the page aborted when it left a
 *   screen has no answer, so only its request is checked; a planted plain
 *   request fails the check, aborted or answered, in Chrome and without it.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { EncryptedHost, SeenRequest } from "./encryptedHost";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { chromeProfile } from "../../jobs/e2e/profile";
import { chromePath } from "../../security/e2e/harness";
import { AUDIENCE, MARKER, startEncryptedHost } from "./encryptedHost";

/** Each Chrome case's deadline: a case loads a console and waits for screens. */
const CHROME_TEST_TIMEOUT = 60_000;

/** The media type of an encrypted body. */
const MEDIA_TYPE = "application/vnd.bunnery.encrypted";

/** One request the page's `fetch` sent, as the page recorded it. */
interface Recorded {
  /** The full address. */
  url: string;
  /** The method. */
  method: string;
  /** The request's content type. */
  type: string | null;
  /** Whether the request carries its message in the encryption's header. */
  sealedHeader: boolean;
  /** The body as text. */
  body: string;
  /** The answer's status; `null` until it came. */
  status: number | null;
  /** The answer's content type. */
  replyType: string | null;
  /** The answer's body as text; `null` while unread, and for a live stream. */
  reply: string | null;
  /** The name of the error the page's `fetch` rejected with; `null` while it has not. */
  failed: string | null;
  /** Whether the page aborted it before its answer came: it has none. */
  cancelled: boolean;
}

/** One WebSocket message, as the page recorded it on the wire. */
interface WireMessage {
  /** Whether it was a binary message. */
  binary: boolean;
  /** Its text, or its bytes read as text. */
  text: string;
}

/** What the page recorded (`window.__rec`). */
interface Recording {
  /** Every WebSocket the page opened. */
  sockets: {
    url: string;
    protocols: string[];
    sent: WireMessage[];
    received: WireMessage[];
    close: number | null;
  }[];
  /** What the page's `fetch` sent. */
  requests: Recorded[];
  /** What the host's `fetch` was given, in mode `both`. */
  hostFetch: {
    url: string;
    type: string | null;
    sealedHeader: boolean;
    body: string;
  }[];
  /** Whether the console was mounted. */
  ready: boolean;
  /** Why the page's script failed, if it did. */
  error: string | null;
}

/** Whether a request carries an encrypted message. */
function encrypted(request: Recorded): boolean {
  return request.type === MEDIA_TYPE || request.sealedHeader;
}

/** The recorded requests to an API (`/jobs-api`, `/sec-api`). */
function apiRequests(recording: Recording): Recorded[] {
  return recording.requests.filter((request) =>
    /\/(?:jobs|sec)-api\//.test(new URL(request.url).pathname),
  );
}

/**
 * What is wrong with `recording`'s API requests: each one sent unencrypted
 * or with the marker in it, and each answer that came other than encrypted,
 * or with the marker in it. A request the page cancelled (a console aborts
 * a screen's reads when it is left) is checked as sent, and has no answer to
 * check. Fewer than three answered requests is a problem too.
 */
function encryptionProblems(recording: Recording): string[] {
  const problems: string[] = [];
  const requests = apiRequests(recording);
  const answered = requests.filter((request) => !request.cancelled);
  if (answered.length < 3) {
    problems.push(
      `${answered.length} of ${requests.length} API requests answered, not 3 or more`,
    );
  }
  for (const request of requests) {
    const where = `${request.method} ${request.url}`;
    if (!encrypted(request)) problems.push(`${where}: sent unencrypted`);
    if (request.body.includes(MARKER)) {
      problems.push(`${where}: the marker in its body`);
    }
    if (request.cancelled) continue;
    if (request.status !== 200) {
      problems.push(
        `${where}: answered ${request.status}${request.failed === null ? "" : `, failed with ${request.failed}`}`,
      );
    }
    if (request.replyType !== MEDIA_TYPE) {
      problems.push(`${where}: answered as ${request.replyType}`);
    }
    if ((request.reply ?? "").includes(MARKER)) {
      problems.push(`${where}: the marker in its answer`);
    }
  }
  return problems;
}

/** Asserts every API request and answer of `recording` was encrypted, and the marker crossed in neither. */
function expectAllEncrypted(recording: Recording): Recorded[] {
  expect(encryptionProblems(recording)).toEqual([]);
  return apiRequests(recording);
}

/** Page-side: resolves `true` once `selector` matches, `false` after `ms`. */
function waitScript(selector: string, ms: number): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      if (document.querySelector(${JSON.stringify(selector)})) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}

/** Page-side: resolves `true` once the page shows `text`, `false` after `ms`. */
function waitText(text: string, ms: number): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      if (document.body.textContent.includes(${JSON.stringify(text)})) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}

describe.skipIf(chromePath === undefined)(
  `the consoles' encryptor and fetch, in Chrome${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`,
  () => {
    let host: EncryptedHost;
    let view: Bun.WebView;
    const profile = chromeProfile("encrypted-mount");
    /** Console errors since the last case started. */
    const errors: string[] = [];

    beforeAll(async () => {
      host = await startEncryptedHost();
      // Warm each console's bundle before the browser asks.
      for (const ui of ["jobs", "security"]) {
        expect((await fetch(`${host.origin}/ui/${ui}/mount.js`)).status).toBe(
          200,
        );
      }
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath!,
          argv: ["--use-gl=disabled"],
        },
        dataStore: profile.dataStore,
        width: 1280,
        height: 900,
        console: (type, ...args) => {
          if (type === "error") errors.push(args.map(String).join(" "));
        },
      });
    }, 180_000);

    afterAll(async () => {
      view?.close();
      await profile.remove();
      await host?.close();
    }, 30_000);

    /** Opens a console's page and waits for it to mount. */
    async function open(ui: string, mode: string): Promise<void> {
      errors.length = 0;
      await view.navigate(`${host.origin}/host/${ui}/${mode}/`);
      await view.evaluate(
        `document.addEventListener("securitypolicyviolation", (e) => (window.__violations ??= []).push(e.violatedDirective + " " + e.blockedURI))`,
      );
      const ready = await view.evaluate<boolean>(`new Promise((resolve) => {
        const deadline = Date.now() + 20000;
        const check = () => {
          if (window.__rec && (window.__rec.ready || window.__rec.error)) return resolve(window.__rec.ready);
          if (Date.now() > deadline) return resolve(false);
          setTimeout(check, 50);
        };
        check();
      })`);
      if (!ready)
        throw new Error(
          `${ui}/${mode} did not mount: ${await rec().then((r) => r.error)}`,
        );
    }

    /** Waits for `selector`, or fails naming it and the console. */
    async function waitFor(selector: string): Promise<void> {
      if (!(await view.evaluate<boolean>(waitScript(selector, 20_000)))) {
        throw new Error(
          `${selector} never appeared; console:\n${errors.join("\n")}`,
        );
      }
    }

    /**
     * What the page recorded, once every request it sent is answered, its
     * answer read (a live stream's is not), or its `fetch` rejected, as a
     * cancelled one's does; after 15 s, as it stands.
     */
    async function rec(): Promise<Recording> {
      return JSON.parse(
        await view.evaluate<string>(`new Promise((resolve) => {
          const deadline = Date.now() + 15000;
          const check = () => {
            const rec = window.__rec;
            const pending = rec.requests.some((r) => r.failed === null && (r.status === null || (r.reply === null && !new URL(r.url).pathname.endsWith("/live"))));
            if (!pending || Date.now() > deadline) return resolve(JSON.stringify(rec));
            setTimeout(check, 50);
          };
          check();
        })`),
      ) as Recording;
    }

    /** The CSP violations the page saw. */
    async function cspViolations(): Promise<string[]> {
      return view.evaluate<string[]>("window.__violations ?? []");
    }

    it(
      "jobs, with encryptor: the screens load, a queue pauses, and every request and answer is encrypted",
      async () => {
        await open("jobs", "encrypted");
        await waitFor('[data-testid="overview"]');
        await view.evaluate(`window.__ui.navigate("/queues")`);
        await waitFor('[data-testid="queues-list"]');
        // The queue the API lists, opened by the console.
        expect(await view.evaluate<boolean>(waitText(MARKER, 20_000))).toBe(
          true,
        );
        await view.evaluate(`window.__ui.navigate("/queues/${MARKER}")`);
        await view.evaluate(`new Promise((resolve) => {
          const deadline = Date.now() + 20000;
          const check = () => {
            const button = [...document.querySelectorAll('[aria-label="Queue actions"] button')].find((b) => b.textContent.trim() === "Pause");
            if (button) { button.click(); return resolve(true); }
            if (Date.now() > deadline) return resolve(false);
            setTimeout(check, 50);
          };
          check();
        })`);
        await waitFor('[aria-label="Queue actions"] button.btn-primary');
        const recording = await rec();
        const requests = expectAllEncrypted(recording);
        const pause = requests.find(
          (request) =>
            request.method === "POST" && request.url.endsWith("/pause"),
        );
        expect(pause?.type).toBe(MEDIA_TYPE);
        // The part the encryptor loads for the console came as its own chunk.
        expect(
          recording.requests.some((request) =>
            /\/enc\/chunk-[^/]+\.js$/.test(request.url),
          ) ||
            (await view.evaluate<boolean>(
              `performance.getEntriesByType("resource").some((e) => /\\/enc\\/chunk-/.test(e.name))`,
            )),
        ).toBe(true);
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "jobs, with encryptor, negative control: a plain request planted on the page fails the check, cancelled or answered",
      async () => {
        await open("jobs", "encrypted");
        await waitFor('[data-testid="overview"]');
        await rec();
        // Sent by the page's own fetch, past the console's encryptor: one
        // aborted at once, as a console aborts a screen's reads, one aborted
        // with a reason of its own, as an SSE client's close() ends a live
        // stream, and one answered.
        await view.evaluate(`(async () => {
          const controller = new AbortController();
          const cancelled = window.fetch("/jobs-api/queues?planted=cancelled", { signal: controller.signal });
          controller.abort();
          await cancelled.catch(() => {});
          const closer = new AbortController();
          const closed = window.fetch("/jobs-api/queues?planted=closed", { signal: closer.signal });
          closer.abort(Symbol("closed"));
          await closed.catch(() => {});
          await window.fetch("/jobs-api/queues?planted=answered").then((r) => r.arrayBuffer(), () => {});
          return true;
        })()`);
        const recording = await rec();
        const planted = (request: Recorded): boolean =>
          new URL(request.url).searchParams.has("planted");
        const cancelled = recording.requests.find((request) =>
          request.url.endsWith("planted=cancelled"),
        );
        expect(cancelled).toMatchObject({
          cancelled: true,
          failed: "AbortError",
          status: null,
        });
        expect(
          recording.requests.find((request) =>
            request.url.endsWith("planted=closed"),
          ),
        ).toMatchObject({
          cancelled: true,
          failed: "Symbol(closed)",
          status: null,
        });
        const problems = encryptionProblems(recording);
        expect(problems).toContain(
          `GET ${host.origin}/jobs-api/queues?planted=cancelled: sent unencrypted`,
        );
        expect(problems).toContain(
          `GET ${host.origin}/jobs-api/queues?planted=closed: sent unencrypted`,
        );
        // Cancelled, so not called unanswered.
        expect(
          problems.filter((problem) => problem.includes("planted=closed")),
        ).toEqual([
          `GET ${host.origin}/jobs-api/queues?planted=closed: sent unencrypted`,
        ]);
        expect(problems).toContain(
          `GET ${host.origin}/jobs-api/queues?planted=answered: sent unencrypted`,
        );
        expect(problems).toContain(
          `GET ${host.origin}/jobs-api/queues?planted=answered: answered 415`,
        );
        // Without the planted ones, the same recording passes.
        expect(
          encryptionProblems({
            ...recording,
            requests: recording.requests.filter((request) => !planted(request)),
          }),
        ).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "jobs, with encryptor and fetch: the host's fetch is given the encrypted requests",
      async () => {
        await open("jobs", "both");
        await waitFor('[data-testid="overview"]');
        const recording = await rec();
        expectAllEncrypted(recording);
        const given = recording.hostFetch.filter((call) =>
          call.url.includes("/jobs-api/"),
        );
        expect(given.length).toBeGreaterThan(2);
        for (const call of given) {
          expect(call.type === MEDIA_TYPE || call.sealedHeader).toBe(true);
          expect(call.body).not.toContain(MARKER);
        }
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "jobs, with encryptor: the live socket is encrypted, goes live, and nothing on it is readable",
      async () => {
        await open("jobs", "encrypted");
        await waitFor('[data-testid="overview"]');
        // The server's answer to the hello, then its `hello`: live.
        expect(
          await view.evaluate<boolean>(`new Promise((resolve) => {
            const deadline = Date.now() + 20000;
            const check = () => {
              if ((window.__rec.sockets[0]?.received.length ?? 0) >= 2) return resolve(true);
              if (Date.now() > deadline) return resolve(false);
              setTimeout(check, 50);
            };
            check();
          })`),
        ).toBe(true);
        const before = (await rec()).sockets;
        await host.jobs.queue(MARKER).add("pay", { to: "someone else" });
        // The event's frame arrives: one more received message.
        const grew = await view.evaluate<boolean>(`new Promise((resolve) => {
          const deadline = Date.now() + 20000;
          const check = () => {
            const count = window.__rec.sockets.reduce((n, s) => n + s.received.length, 0);
            if (count > ${before.reduce((n, socket) => n + socket.received.length, 0)}) return resolve(true);
            if (Date.now() > deadline) return resolve(false);
            setTimeout(check, 50);
          };
          check();
        })`);
        expect(grew).toBe(true);
        const { sockets } = await rec();
        expect(sockets).toHaveLength(1);
        const [socket] = sockets;
        expect(new URL(socket.url).pathname).toBe("/jobs-api/ws");
        expect(socket.protocols).toEqual(["bun-jobs.v1.encrypted"]);
        expect(socket.sent.length).toBeGreaterThan(1);
        expect(socket.received.length).toBeGreaterThan(2);
        for (const message of [...socket.sent, ...socket.received]) {
          expect(message.binary).toBe(true);
          for (const plain of [MARKER, "hello", "subscribe", '"seq"'])
            expect(message.text).not.toContain(plain);
        }
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "security, with encryptor: the screens load, the live stream is answered, and every request and answer is encrypted",
      async () => {
        await open("security", "encrypted");
        await waitFor('[data-testid="analytics"]');
        await view.evaluate(`window.__ui.navigate("/bans")`);
        await waitFor('[data-testid="bans"]');
        // The live stream: requested, encrypted, answered.
        expect(
          await view.evaluate<boolean>(`new Promise((resolve) => {
            const deadline = Date.now() + 20000;
            const check = () => {
              if (window.__rec.requests.some((r) => new URL(r.url).pathname.endsWith("/live") && r.status === 200)) return resolve(true);
              if (Date.now() > deadline) return resolve(false);
              setTimeout(check, 50);
            };
            check();
          })`),
        ).toBe(true);
        const requests = expectAllEncrypted(await rec());
        expect(
          requests.some((request) =>
            new URL(request.url).pathname.endsWith("/live"),
          ),
        ).toBe(true);
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    /** Page-side: clicks the try-it's "Send GET" once it shows, then resolves the status it shows, or `null` after 20 s. */
    const SEND_TRY_IT = `new Promise((resolve) => {
      const deadline = Date.now() + 20000;
      let clicked = false;
      const check = () => {
        const panel = document.querySelector('[data-testid="tryit"]');
        const button = panel && [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "Send GET");
        if (!clicked && button) { button.click(); clicked = true; }
        const status = document.querySelector('[data-testid="tryit-status"]');
        if (clicked && status) return resolve(status.textContent.trim());
        if (Date.now() > deadline) return resolve(null);
        setTimeout(check, 50);
      };
      check();
    })`;

    /** Page-side: whether the HTTP reference is on the page with no try-it "Send" button in it. */
    const READ_ONLY_REFERENCE = `new Promise((resolve) => {
      const deadline = Date.now() + 20000;
      const check = () => {
        const docs = document.querySelector('[data-testid="http-docs"]');
        if (docs) return resolve(![...document.querySelectorAll("button")].some((b) => /^Send /.test(b.textContent.trim())));
        if (Date.now() > deadline) return resolve(false);
        setTimeout(check, 50);
      };
      check();
    })`;

    it(
      "jobs, with encryptor: a try-it from its API reference goes encrypted, though the API's own document marks no operation",
      async () => {
        await open("jobs", "encrypted");
        await waitFor('[data-testid="overview"]');
        // Let the overview's reads answer, so leaving it cuts none off.
        await rec();
        await view.evaluate(`window.__ui.navigate("/docs/http/listQueues")`);
        await waitFor('[data-testid="tryit"]');
        const before = apiRequests(await rec()).length;
        expect(await view.evaluate<string | null>(SEND_TRY_IT)).toBe("200");
        const requests = expectAllEncrypted(await rec());
        // The document the reference read, and the try-it after it.
        expect(
          requests.some((request) =>
            new URL(request.url).pathname.endsWith("/openapi.json"),
          ),
        ).toBe(true);
        expect(
          requests
            .slice(before)
            .filter(
              (request) =>
                request.method === "GET" &&
                new URL(request.url).pathname === "/jobs-api/queues",
            ),
        ).toHaveLength(1);
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "security, with encryptor: its API reference reads the document encrypted, and offers no try-it",
      async () => {
        await open("security", "encrypted");
        await waitFor('[data-testid="analytics"]');
        // Let the analytics screen's reads answer, so leaving it cuts none off.
        await rec();
        await view.evaluate(`window.__ui.navigate("/api")`);
        expect(await view.evaluate<boolean>(READ_ONLY_REFERENCE)).toBe(true);
        // Every request encrypted, and every answer, but for the empty 404
        // `encryptedRoute()` leaves plain for a path the API has no route
        // for (this API has no agents, which the console asks about).
        const requests = apiRequests(await rec());
        expect(requests.length).toBeGreaterThan(2);
        for (const request of requests) {
          const where = `${request.method} ${request.url}`;
          // A read the page cancelled on leaving the screen has no answer.
          const answer = request.cancelled
            ? "none: cancelled"
            : request.replyType === MEDIA_TYPE
              ? "encrypted"
              : request.status === 404 && request.reply === ""
                ? "an empty 404"
                : `${request.status} ${request.replyType}`;
          expect({ where, encrypted: encrypted(request), answer }).toEqual({
            where,
            encrypted: true,
            answer: expect.stringMatching(
              /^(?:encrypted|an empty 404|none: cancelled)$/,
            ),
          });
          expect(request.reply ?? "").not.toContain(MARKER);
        }
        const document = requests.find((request) =>
          new URL(request.url).pathname.endsWith("/openapi.json"),
        );
        expect(document?.status).toBe(200);
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    /** Opens a served page at `path`, watching for CSP violations from its start. */
    async function openServed(path: string): Promise<void> {
      // Leave the page before for a blank one, and wait until what it had
      // under way has arrived, so none of it is counted as this page's.
      await view.navigate("about:blank");
      for (let quiet = 0, deadline = Date.now() + 5_000; quiet < 3;) {
        const before = host.seen.length;
        await Bun.sleep(250);
        quiet = host.seen.length === before ? quiet + 1 : 0;
        if (Date.now() > deadline) break;
      }
      errors.length = 0;
      host.seen.length = 0;
      await view.navigate(`${host.origin}${path}`);
      await view.evaluate(
        `document.addEventListener("securitypolicyviolation", (e) => (window.__violations ??= []).push(e.violatedDirective + " " + e.blockedURI))`,
      );
    }

    /** What the API under `prefix` was sent since the page opened. */
    function seenBy(prefix: string): SeenRequest[] {
      return host.seen.filter((request) => request.url.startsWith(prefix));
    }

    /** Whether a request the API was sent carries an encrypted message. */
    function seenEncrypted(request: SeenRequest): boolean {
      return request.type === MEDIA_TYPE || request.sealedHeader;
    }

    it(
      "jobs, served with encryption: its own page opens the API's answers, and every request the API was sent is encrypted",
      async () => {
        await openServed("/served/jobs/queues");
        await waitFor('[data-testid="queues-list"]');
        expect(await view.evaluate<boolean>(waitText(MARKER, 20_000))).toBe(
          true,
        );
        const requests = seenBy("/jobs-api/");
        expect(requests.length).toBeGreaterThan(1);
        for (const request of requests) {
          const where = `${request.method} ${request.url}`;
          expect({ where, encrypted: seenEncrypted(request) }).toEqual({
            where,
            encrypted: true,
          });
        }
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "security, served with encryption: its own page loads its screens, and every request the API was sent is encrypted",
      async () => {
        await openServed("/served/security/bans");
        await waitFor('[data-testid="bans"]');
        const requests = seenBy("/sec-api/");
        expect(requests.length).toBeGreaterThan(1);
        for (const request of requests) {
          const where = `${request.method} ${request.url}`;
          expect({ where, encrypted: seenEncrypted(request) }).toEqual({
            where,
            encrypted: true,
          });
        }
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "jobs, served with encryption: a try-it from its API reference goes encrypted, though the API's own document marks no operation",
      async () => {
        await openServed("/served/jobs/docs/http/listQueues");
        await waitFor('[data-testid="tryit"]');
        const before = seenBy("/jobs-api/").length;
        expect(await view.evaluate<string | null>(SEND_TRY_IT)).toBe("200");
        const requests = seenBy("/jobs-api/");
        expect(
          requests.some((request) => request.url.endsWith("/openapi.json")),
        ).toBe(true);
        expect(
          requests
            .slice(before)
            .filter(
              (request) =>
                request.method === "GET" &&
                request.url.split("?")[0] === "/jobs-api/queues",
            ),
        ).toHaveLength(1);
        for (const request of requests) {
          const where = `${request.method} ${request.url}`;
          expect({ where, encrypted: seenEncrypted(request) }).toEqual({
            where,
            encrypted: true,
          });
        }
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "security, served with encryption: its API reference reads the document encrypted, and offers no try-it",
      async () => {
        await openServed("/served/security/api");
        expect(await view.evaluate<boolean>(READ_ONLY_REFERENCE)).toBe(true);
        const requests = seenBy("/sec-api/");
        expect(
          requests.some((request) => request.url.endsWith("/openapi.json")),
        ).toBe(true);
        for (const request of requests) {
          const where = `${request.method} ${request.url}`;
          expect({ where, encrypted: seenEncrypted(request) }).toEqual({
            where,
            encrypted: true,
          });
        }
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      `jobs, served with encryption and the audience its decryptor checks (${AUDIENCE}): the answers open`,
      async () => {
        await openServed("/served-aud/jobs/queues");
        await waitFor('[data-testid="queues-list"]');
        expect(await view.evaluate<boolean>(waitText(MARKER, 20_000))).toBe(
          true,
        );
        const requests = seenBy("/aud-jobs-api/");
        expect(requests.length).toBeGreaterThan(1);
        for (const request of requests)
          expect(seenEncrypted(request)).toBe(true);
        expect(await cspViolations()).toEqual([]);
        expect(errors).toEqual([]);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "jobs, negative control served with encryption but no audience: the decryptor checking one refuses it, and no data",
      async () => {
        await openServed("/served-noaud/jobs/queues");
        const deadline = Date.now() + 20_000;
        while (seenBy("/aud-jobs-api/").length < 2 && Date.now() < deadline)
          await Bun.sleep(50);
        await Bun.sleep(500);
        const requests = seenBy("/aud-jobs-api/");
        expect(requests.length).toBeGreaterThan(0);
        // Encrypted, but for no audience: refused, so nothing opens.
        for (const request of requests)
          expect(seenEncrypted(request)).toBe(true);
        expect(
          await view.evaluate<boolean>(
            `document.body.textContent.includes(${JSON.stringify(MARKER)})`,
          ),
        ).toBe(false);
      },
      CHROME_TEST_TIMEOUT,
    );

    it(
      "jobs, negative control served without encryption: plain requests, refused, and no data",
      async () => {
        await openServed("/ui/jobs/queues");
        // The page asks the API; give it the time the served cases take.
        const deadline = Date.now() + 20_000;
        while (seenBy("/jobs-api/").length < 2 && Date.now() < deadline)
          await Bun.sleep(50);
        await Bun.sleep(500);
        const requests = seenBy("/jobs-api/");
        expect(requests.length).toBeGreaterThan(0);
        for (const request of requests) {
          const where = `${request.method} ${request.url} ${request.type}`;
          expect({ where, encrypted: seenEncrypted(request) }).toEqual({
            where,
            encrypted: false,
          });
        }
        expect(
          await view.evaluate<boolean>(
            `document.body.textContent.includes(${JSON.stringify(MARKER)})`,
          ),
        ).toBe(false);
      },
      CHROME_TEST_TIMEOUT,
    );

    for (const ui of ["jobs", "security"] as const) {
      it(
        `${ui}, negative control without encryptor: the same server refuses every API request with 415`,
        async () => {
          await open(ui, "plain");
          expect(
            await view.evaluate<boolean>(`new Promise((resolve) => {
              const deadline = Date.now() + 20000;
              const check = () => {
                if (window.__rec.requests.some((r) => r.status === 415)) return resolve(true);
                if (Date.now() > deadline) return resolve(false);
                setTimeout(check, 50);
              };
              check();
            })`),
          ).toBe(true);
          const requests = apiRequests(await rec());
          expect(requests.length).toBeGreaterThan(0);
          for (const request of requests) {
            expect(encrypted(request)).toBe(false);
            expect(request.status).toBe(415);
          }
          expect(
            await view.evaluate<boolean>(
              `document.body.textContent.includes(${JSON.stringify(MARKER)})`,
            ),
          ).toBe(false);
        },
        CHROME_TEST_TIMEOUT,
      );
    }
  },
);

describe("the recording's check (negative controls)", () => {
  /** An API request that went encrypted and came back encrypted. */
  function exchange(path: string, overrides: Partial<Recorded> = {}): Recorded {
    return {
      url: `http://127.0.0.1:1/jobs-api${path}`,
      method: "GET",
      type: null,
      sealedHeader: true,
      body: "",
      status: 200,
      replyType: MEDIA_TYPE,
      reply: "sealed",
      failed: null,
      cancelled: false,
      ...overrides,
    };
  }

  /** A recording of `requests`, with three answered ones before them. */
  function recording(...requests: Recorded[]): Recording {
    return {
      sockets: [],
      requests: [
        exchange("/overview"),
        exchange("/queues"),
        exchange("/meta"),
        ...requests,
      ],
      hostFetch: [],
      ready: true,
      error: null,
    };
  }

  /** A request the page aborted before its answer came. */
  const cancelled: Partial<Recorded> = {
    status: null,
    replyType: null,
    reply: null,
    failed: "AbortError",
    cancelled: true,
  };

  it("passes encrypted requests and answers, and an encrypted request cancelled with no answer", () => {
    expect(
      encryptionProblems(recording(exchange("/analytics/workers", cancelled))),
    ).toEqual([]);
  });

  it("names a plain request the page cancelled", () => {
    expect(
      encryptionProblems(
        recording(
          exchange("/analytics/workers", { ...cancelled, sealedHeader: false }),
        ),
      ),
    ).toEqual([
      "GET http://127.0.0.1:1/jobs-api/analytics/workers: sent unencrypted",
    ]);
  });

  it("names a cancelled request with the marker in its body", () => {
    expect(
      encryptionProblems(
        recording(
          exchange("/queues/x/pause", {
            ...cancelled,
            method: "POST",
            body: MARKER,
          }),
        ),
      ),
    ).toEqual([
      "POST http://127.0.0.1:1/jobs-api/queues/x/pause: the marker in its body",
    ]);
  });

  it("names a request still unanswered, or one that failed other than by the page's abort", () => {
    const unanswered = { status: null, replyType: null, reply: null };
    expect(
      encryptionProblems(
        recording(
          exchange("/a", unanswered),
          exchange("/b", { ...unanswered, failed: "TypeError" }),
          exchange("/c", { ...unanswered, failed: "AbortError" }),
        ),
      ),
    ).toEqual([
      "GET http://127.0.0.1:1/jobs-api/a: answered null",
      "GET http://127.0.0.1:1/jobs-api/a: answered as null",
      "GET http://127.0.0.1:1/jobs-api/b: answered null, failed with TypeError",
      "GET http://127.0.0.1:1/jobs-api/b: answered as null",
      "GET http://127.0.0.1:1/jobs-api/c: answered null, failed with AbortError",
      "GET http://127.0.0.1:1/jobs-api/c: answered as null",
    ]);
  });

  it("names a plain answer, and an answer with the marker in it", () => {
    expect(
      encryptionProblems(
        recording(
          exchange("/a", { replyType: "application/json", reply: "{}" }),
          exchange("/b", { reply: MARKER }),
        ),
      ),
    ).toEqual([
      "GET http://127.0.0.1:1/jobs-api/a: answered as application/json",
      "GET http://127.0.0.1:1/jobs-api/b: the marker in its answer",
    ]);
  });

  it("names a recording whose requests were all but two cancelled", () => {
    expect(
      encryptionProblems({
        ...recording(),
        requests: [
          exchange("/a"),
          exchange("/b"),
          exchange("/c", cancelled),
          exchange("/d", cancelled),
        ],
      }),
    ).toEqual(["2 of 4 API requests answered, not 3 or more"]);
  });
});
