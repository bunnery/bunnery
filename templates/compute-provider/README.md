# bun-jobs-provider-example

A starter template for a @bunnery/jobs (`@bunnery/jobs`) compute provider:
a package that teaches @bunnery/jobs' summon controller to start workers on a
platform, and carries a remote worker's requests to an executor running
there. It is written for **Acme Compute**, a fictional platform, so it can
never go stale against a real API, and it passes both conformance kits as it
stands.

```text
src/index.ts             the provider: identity, capabilities, summon, status, cancel, validate, execute
src/config.ts            the config schema (toStandardSchema, no library)
src/errors.ts            Acme's errors → ProviderError, one table
test/fake-platform.ts    a fake of Acme's API, for the summon kit
test/conformance.test.ts runProviderConformance + assertConformance, green
test/fake-invoke.ts      a fake of Acme's invoke API, for the execute kit
test/execute.test.ts     runExecuteConformance + assertConformance, green
scripts/build.ts         dist/: the bundle and the declarations
scripts/check-types.ts   packs, installs outside, type-checks as a user would
bun-timings.json         per-file test durations: bun run test's schedule
```

Both facets: `summon` starts workers in an Acme pool, and `execute` carries
a remote worker's signed requests to an executor the pool runs. A real
provider may have either, or both; delete the half you do not need, with its
fake, its test, its keyword and its `"bun-jobs"` entries. The execute facet
needs @bunnery/jobs 4.4.0 or later.

## Quick start, as a checklist

1. **Copy this directory** and rename the package `bun-jobs-provider-<platform>`
   (or `@<scope>/bun-jobs-provider-<platform>`). Keep the keywords
   `bun-jobs-provider` and `bun-jobs-provider-summon`: they make it findable.
2. **Remove `private`** from `package.json`, and **`overrides`**:
   `overrides` points the install at the bunnery repo's own packages, and
   works only inside that repo. Without it, `@bunnery/jobs` comes
   from npm (4.4.0, on the `latest` tag).
   To build against an unreleased checkout of bunnery instead, pack the
   packages from it (with `@bunnery/contract`, which @bunnery/common
   depends on, and `@bunnery/sql`, which @bunnery/jobs depends on) and
   point `overrides` at the tarballs:

   ```bash
   cd /path/to/bunnery && bun install
   (cd packages/contract && bun pm pack --destination /path/to/tarballs)
   (cd packages/common && bun pm pack --destination /path/to/tarballs)
   (cd packages/sql && bun pm pack --destination /path/to/tarballs)
   (cd packages/jobs && bun pm pack --destination /path/to/tarballs)
   ```

   ```json
   {
     "overrides": {
       "@bunnery/jobs": "file:/path/to/tarballs/bunnery-jobs-4.4.0.tgz",
       "@bunnery/common": "file:/path/to/tarballs/bunnery-common-4.4.0.tgz",
       "@bunnery/contract": "file:/path/to/tarballs/bunnery-contract-4.4.0.tgz",
       "@bunnery/sql": "file:/path/to/tarballs/bunnery-sql-4.4.0.tgz"
     }
   }
   ```

   Not the checkout's directories: installed that way from outside the repo,
   @bunnery/common arrives without its own dependencies
   ([oven-sh/bun#44299](https://github.com/oven-sh/bun/issues/44299)).
3. **Identity**: `name` and `version` equal to `package.json`'s; a `kind` of
   1-24 lowercase letters, digits and dashes; `apiVersion` written as a
   literal, and repeated in `package.json`'s `"bun-jobs"` field. A test holds
   the two equal. The template declares summon `0.2`, the version that
   serves a summon group's shared unit (one unit for several queues), which
   the kit's `summon.handoff.shared-unit` proves; under `0.1` a controller
   refuses a shared unit, and the kit skips that check.
4. **Config**: any Standard Schema. Validate synchronously where you can, so a
   bad config throws at once. List every secret's path in `secrets`: it is
   redacted from every log. `describe()` returns facts, never a secret.
5. **Capabilities**: declare what the platform does, not what you hope it
   does. The controller reads them instead of knowing your platform: `style`,
   `dedupe` with the platform's real token limits, `passes: "argv"` when the
   platform takes command-line arguments (never the environment), or
   `passes: "lookup"` for a pool deployed once whose units look their
   attempt up (its fake then needs `deploy`), the boot budget, the shutdown
   signal and grace, the lifetime cap.
6. **`summon()`**: send `request.dedupeKey` as the platform's token, and
   `request.argv` as the unit's arguments, whole and in order: a unit for
   several queues repeats `--bun-jobs-summon-queue=`, and the kit's
   `summon.argv.round-trip` checks that every argument arrives, in order;
   `summon.handoff.shared-unit` then summons one real unit for two queues
   and checks that it registers on both, drains both and exits 0. Under a strict token, send nothing
   that is not a function of the request's id: never `demand` or `reason`.
   Call through `ctx.fetch` with `ctx.signal`, never the global `fetch`.
7. **Errors**: a `SummonResult` when the platform answered normally
   (`unavailable` for "no capacity" on a 200), a `ProviderError` when it did
   not. One table from the platform's codes to the six kinds.
8. **Optional hooks**: `status()` and `cancel()` explain and clean up a lost
   attempt; `validate()` is a preflight that starts nothing.
9. **The execute facet**, if the platform runs executors: build it with
   `exchangeTransport()` from `@bunnery/jobs/provider`.
   - **Carry each request and answer whole.** The worker signs the exact
     bytes and verifies the answer, so never parse and re-serialise a body
     or drop a header: send the body as bytes (base64 inside a JSON
     envelope, as Acme's invoke API takes it), and rebuild the `Response`
     from the bytes that came back. The kit's `execute.bytes.unchanged`
     fails a facet that changes a byte.
   - **Return the executor's answers.** A 401 or a 503 from the executor is a
     response; throw a `ProviderError` only for the platform's own failure,
     with the same error table as the summon facet.
   - **Declare the platform's real limits**: `maxDurationMs`,
     `maxMessageBytes` (what fits once the body is encoded), `maxConcurrency`,
     and `streaming: false` when the platform answers once.
   - **`locate()`** names the executor's address and a label for the record;
     call through `ctx.fetch` with `ctx.signal`.
   - Declare `execute` in `apiVersion`, in the `"bun-jobs"` field's `facets`
     and `apiVersion`, and add the keyword `bun-jobs-provider-execute`.
10. **The fakes**: the platform's routes and its error bodies, faithfully.
   `fakePlatform()` does the summon kit's bookkeeping;
   `fakeExecutePlatform()` runs a real executor behind the execute kit's,
   with `unwrap` and `wrap` for the platform's envelope and `faults` for
   its error bodies.
11. **Run the gate**:

    ```bash
    bun install
    bun run test                # both conformance kits, green
    bun scripts/check-types.ts  # the shipped declarations, as a user sees them
    ```

    `check-types.ts` type-checks with `bun check`, so it needs Bun 1.4.3 or
    later; the plugin itself runs wherever @bunnery/jobs does (Bun 1.4.2 or
    later). The declarations are still emitted by `tsc` (`scripts/build.ts`),
    because `bun check` only checks: TypeScript 7's, the `typescript-7`
    devDependency, while `typescript` (6) stays for `check-types.ts`, which
    uses TypeScript's compiler API.

    `bun run test` runs the test files in parallel, slowest first by
    `bun-timings.json`: scheduling hints only, safe to delete or leave stale
    (a test file it does not list still runs). `bun run test:timings`
    re-measures it; run it after adding or renaming a test file. `bun run test:serial` is a plain
    `bun test`, in one process, for debugging.

12. **Publish**: the peer range is one @bunnery/jobs minor while the plugin API is
    `0.x`. Publishing the kit's report (`report.toMarkdown()`) tells users
    what was tested, and that it was tested against a fake.
