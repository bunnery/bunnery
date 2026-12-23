# Evidence: CAPTCHA plan

Evidence for [`captcha.md`](../../captcha.md).

Recorded 2026-12-23 against `develop` at `63aa8551`, Bun 1.5.0+9749a871a.

## E1. The providers' published test keys, against the real verify endpoints

Only published test keys were sent. No personal data, no `remoteip`.

```bash
curl -s https://challenges.cloudflare.com/turnstile/v0/siteverify \
  --data-urlencode secret=1x0000000000000000000000000000000AA \
  --data-urlencode response=XXXX.DUMMY.TOKEN.XXXX
{"challenge_ts":"2026-12-23T11:34:40.937Z","error-codes":[],"hostname":"example.com","metadata":{"result_with_testing_key":true},"success":true}

curl -s https://challenges.cloudflare.com/turnstile/v0/siteverify \
  --data-urlencode secret=3x0000000000000000000000000000000AA \
  --data-urlencode response=XXXX.DUMMY.TOKEN.XXXX
{"error-codes":["timeout-or-duplicate"],"success":false,"messages":[],"metadata":{"result_with_testing_key":true}}

curl -s https://api.hcaptcha.com/siteverify \
  --data-urlencode secret=0x0000000000000000000000000000000000000000 \
  --data-urlencode response=10000000-aaaa-bbbb-cccc-000000000001 \
  --data-urlencode sitekey=10000000-ffff-ffff-ffff-000000000001
{"success":true,"credit":false,"hostname":"dummy-key-pass","challenge_ts":"2026-12-23T11:36:42.410Z"}

curl -s https://www.google.com/recaptcha/api/siteverify \
  --data-urlencode secret=6LeIxAcTAAAAAGG-vFI1TnRWxMZNFuojJ4WifJWe \
  --data-urlencode response=anything
{ "success": true, "challenge_ts": "2026-12-23T11:34:42Z", "hostname": "testkey.google.com" }
```

What this shows:

- Each test key answers a fixed **hostname**: `example.com` (Turnstile),
  `dummy-key-pass` (hCaptcha), `testkey.google.com` (reCAPTCHA). None of them
  is the app's host.
- Turnstile marks a test-key result: `metadata.result_with_testing_key: true`.
- The reCAPTCHA test secret accepts **any** token, and answers **no `score`
  and no `action`**: it is a v2 answer.

## E2. Today's adapters, probed (`adapter-probes.ts`)

`bun docs/plans/bun-security/evidence/captcha/adapter-probes.ts` from the
repository root (imports `packages/security/lib/challenge/captcha.ts` by a
relative path; an injected `fetch` answers as each provider does):

```
hcaptcha with action: { ok: false, reason: "for another action: undefined" }
turnstile dummy keys, default hostnames: { ok: false, reason: "solved on another host: example.com" }
```

- `hcaptcha({ action })` refuses every good token: hCaptcha's siteverify
  answers no `action`, and the shared adapter compares it.
- `turnstile()` with Cloudflare's dummy keys refuses every token unless
  `hostnames: ["example.com"]` is passed, because the default hostname check is
  the request's host (E1). The README says neither.

## E3. The existing test file

`cd packages/security && bun test __tests__/challenge/captcha.test.ts`:
15 pass, 0 fail, 61 `expect()` calls, 145 ms.
