# Evidence for the @bunnery/i18n plan

Probes run on 2026-12-24 with Bun 1.5.0+9749a871a, Linux x64, against
develop e31ce484 (the localisation core of #1236 in @bunnery/ui's kit) and,
for the AOT driver, the same files with #1240 applied (unchanged by it).

| File | What it shows | How to run |
|---|---|---|
| `size.probe.ts`, `size.out.txt` | The core's bytes in a browser bundle: all of it 11,314 B minified / 4,576 B gzipped; the translator alone 9,112 / 3,717; negotiation alone 877 / 504; intl-messageformat 34,243 / 9,999 | `bun docs/plans/i18n/evidence/size.probe.ts` from the root |
| `aot-driver.ts`, `aot-explain.out.txt` | `bun check --aot --explain` on a server-shaped use: 75% of property accesses at full speed (60 of 80), no warnings, 19 notes (the arguments record read by a computed name, the parser's `word()`) | see the file's header |
| `store-shape.probe.ts` | A `@bunnery/cache` cache is assignable to the structural store the plan proposes, with no import between the packages; the commented line is the negative control (TS2741) | copy into `packages/cache/`, point the import at `./lib/index`, `bun --check` it |

The Q14 speed figures are @bunnery/ui's (`packages/ui/scripts/i18n-bench.ts`,
run once with the user's yes on 2026-12-24 at a load of about 33): 497 ns a
message for the core against 1,626 ns for intl-messageformat 13.0.0; a
50-row page 0.099 ms against 0.325 ms.
