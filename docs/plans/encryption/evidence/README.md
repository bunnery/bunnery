# Evidence for the encryption plan

Run 2026-12-17 on develop `e3fc043a`, Bun 1.5.0-canary.1+a3eb13914, linux-x64,
16 cores, load about 2. These are throwaway prototypes, not the package's code:
they skip checks the plan requires. Run each from the repository root with
`bun docs/plans/encryption/evidence/<file>`.

| File | Shows |
|---|---|
| `webcrypto.ts` | HPKE on WebCrypto alone: the RFC 9180 A.1 shared secret reproduced, timings for X25519 and P-256, ML-KEM-768 present in Bun |
| `node-crypto.ts` | the synchronous server half: the same RFC value, timings to 25 MiB, 1.2 µs for a 200 B session frame |
| `client-to-route.ts` | `@bunnery/client` to `BunRouter` and `BunHttpAdapter`: the body opened before `validate()`, replies and validation errors encrypted, nothing readable in the 4 messages of each run, a plain request refused |
| `upload.ts` | a multipart body parsed after decryption, only by writing the private `_buffer`: why `req.replaceBody` is needed |
| `nest-guard.ts` | a method guard decrypts before the pipes, and the exception filter's answer is encrypted (run from `packages/nest`, see its header) |
| `chrome-to-bun.ts` | headless Chrome 158 encrypts, Bun decrypts and encrypts the reply, Chrome opens it |
| `secure-context.ts` | `crypto.subtle` is missing on `http://<LAN address>`, present on localhost |
