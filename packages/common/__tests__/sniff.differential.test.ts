/**
 * Differential test: `detectFileType`'s synchronous check
 * (`lib/utils/sniff.ts`) against `file-type` itself, on built files of each
 * format, their edge cases (truncated headers, animated PNGs, JPEG-LS, tiny
 * files, RIFF headers another rule claims) and random mutations of them. The
 * seed is random per run and printed; `DIFF_SEED=<n>` replays one.
 */
import { describe, expect, it } from "bun:test";
import { fileTypeFromBuffer } from "file-type";
import { detectBufferType, sniffCommonType } from "../lib/utils/sniff";

const SEED = Number(
  process.env.DIFF_SEED ?? Math.floor(Math.random() * 2 ** 31),
);
// eslint-disable-next-line no-console -- the seed is the reproduction of a failure
console.log(`sniff differential seed: ${SEED} (DIFF_SEED=${SEED} replays it)`);

/** Mutated files: 20,000 by default, `DIFF_CASES` to change it. */
const CASES = Number(process.env.DIFF_CASES ?? 20_000);

/** mulberry32: a seeded generator with a full 2³² period. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
];
const u32le = (n: number) => u32(n).reverse();

/** A PNG chunk: length, type, data and CRC. */
function chunk(type: string, data: number[], length = data.length): number[] {
  const body = new Uint8Array([...ascii(type), ...data]);
  return [...u32(length), ...body, ...u32(Bun.hash.crc32(body))];
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const IDAT = chunk("IDAT", [0x78, 0x9c, 0x63, 0, 1, 0, 0, 5, 0, 1]);
const IEND = chunk("IEND", []);
const png = (...chunks: number[][]) => [...SIGNATURE, ...chunks.flat()];
const riff = (size: number, form: string, rest: number[] = []) => [
  ...ascii("RIFF"),
  ...u32le(size),
  ...ascii(form),
  ...rest,
];
const jfif = [
  0xff,
  0xd8,
  0xff,
  0xe0,
  0,
  16,
  ...ascii("JFIF"),
  0,
  1,
  1,
  0,
  0,
  1,
  0,
  1,
  0,
  0,
  0xff,
  0xd9,
];

/** Named files: each format, and the cases the check must leave to file-type. */
const FILES: Record<string, number[]> = {
  "jpeg (JFIF)": jfif,
  "jpeg (Exif)": [0xff, 0xd8, 0xff, 0xe1, 0, 8, ...ascii("Exif"), 0, 0],
  "jpeg, 3 bytes": [0xff, 0xd8, 0xff],
  "jpeg, 2 bytes": [0xff, 0xd8],
  "jpeg-ls": [0xff, 0xd8, 0xff, 0xf7, 0, 0, 0, 0],
  gif89a: [...ascii("GIF89a"), 1, 0, 1, 0, 0, 0, 0, 0x3b],
  gif87a: [...ascii("GIF87a"), 1, 0, 1, 0, 0, 0, 0, 0x3b],
  "gif, 3 bytes": ascii("GIF"),
  "gif, 2 bytes": ascii("GI"),
  png: png(IHDR, IDAT, IEND),
  "png with ancillary chunks": png(
    IHDR,
    chunk("gAMA", [0, 0, 0xb1, 0x8f]),
    chunk("tEXt", ascii("Comment\0hi")),
    IDAT,
    IEND,
  ),
  "png, animated": png(
    IHDR,
    chunk("acTL", [0, 0, 0, 1, 0, 0, 0, 0]),
    IDAT,
    IEND,
  ),
  "png, signature only": SIGNATURE,
  "png, cut in IHDR": png(IHDR).slice(0, 20),
  "png, cut before IDAT": png(IHDR, chunk("tEXt", ascii("a\0b"))),
  "png, cut in a chunk header": png(IHDR, IDAT).slice(0, 8 + 25 + 5),
  "png, IHDR of 12 bytes": png(
    chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0]),
    IDAT,
  ),
  "png, second IHDR of 12 bytes": png(
    IHDR,
    chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0]),
    IDAT,
  ),
  "png, no IHDR first": png(chunk("tEXt", ascii("a\0b")), IHDR, IDAT),
  "png, CgBI first (Apple)": png(chunk("CgBI", [0x50, 0, 0x20, 2]), IHDR, IDAT),
  "png, negative chunk length": png(
    IHDR,
    [0x80, 0, 0, 0, ...ascii("tEXt")],
    IDAT,
  ),
  "png, chunk longer than the file": png(
    IHDR,
    chunk("tEXt", [1, 2, 3], 1000),
    IDAT,
  ),
  "png, IEND before IDAT": png(IHDR, IEND),
  "png, 600 chunks before IDAT": png(
    IHDR,
    ...Array.from({ length: 600 }, () => chunk("tEXt", [0x61, 0])),
  ),
  "png, signature broken": [
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0b,
    ...IHDR,
    ...IDAT,
  ],
  "webp (VP8)": riff(30, "WEBP", [
    ...ascii("VP8 "),
    ...u32le(18),
    ...Array.from({ length: 18 }, () => 0),
  ]),
  "webp, 12 bytes": riff(4, "WEBP"),
  "webp, 11 bytes": riff(4, "WEBP").slice(0, 11),
  "riff wav": riff(36, "WAVE", ascii("fmt ")),
  "riff avi": riff(36, "AVI ", ascii("LIST")),
  "riff whose size reads `free`": [
    ...ascii("RIFF"),
    ...ascii("free"),
    ...ascii("WEBP"),
  ],
  "riff whose size reads `moov`": [
    ...ascii("RIFF"),
    ...ascii("moov"),
    ...ascii("WEBP"),
  ],
  "riff whose size reads `mdat`": [
    ...ascii("RIFF"),
    ...ascii("mdat"),
    ...ascii("WEBP"),
  ],
  "riff whose size reads `wide`": [
    ...ascii("RIFF"),
    ...ascii("wide"),
    ...ascii("WEBP"),
  ],
  "riff whose size reads `ftyp`": [
    ...ascii("RIFF"),
    ...ascii("ftyp"),
    ...ascii("WEBP"),
  ],
  pdf: ascii("%PDF-1.7\n%âãÏÓ\n1 0 obj\n"),
  mp4: [0, 0, 0, 0x18, ...ascii("ftypmp42"), 0, 0, 0, 0, ...ascii("mp42isom")],
  zip: [0x50, 0x4b, 3, 4, 20, 0, 0, 0, 0, 0],
  gzip: [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3],
  bmp: [0x42, 0x4d, 0x3a, 0, 0, 0, 0, 0, 0, 0, 0x36, 0, 0, 0],
  text: ascii("hello, world\n"),
  "one byte": [0xff],
  empty: [],
};

/** file-type's answer and ours, for `bytes`. */
async function both(bytes: Uint8Array) {
  const theirs = await fileTypeFromBuffer(bytes);
  const sync = sniffCommonType(bytes);
  const ours = await detectBufferType(bytes);
  return { theirs, sync, ours };
}

describe("detectFileType answers as file-type does", () => {
  it("on each named file, and answers the common formats without file-type", async () => {
    const answeredSync: string[] = [];
    for (const [name, list] of Object.entries(FILES)) {
      const { theirs, sync, ours } = await both(new Uint8Array(list));
      expect(ours, name).toEqual(theirs);
      if (sync !== undefined) {
        expect(sync, name).toEqual(theirs!);
        answeredSync.push(name);
      }
    }
    expect(answeredSync).toEqual([
      "jpeg (JFIF)",
      "jpeg (Exif)",
      "jpeg, 3 bytes",
      "gif89a",
      "gif87a",
      "gif, 3 bytes",
      "png",
      "png with ancillary chunks",
      "webp (VP8)",
      "webp, 12 bytes",
    ]);
  });

  it("on random mutations of each format", async () => {
    const next = random(SEED);
    const seeds = Object.values(FILES).filter((list) => list.length > 0);
    let sync = 0;
    const wrong: unknown[] = [];
    for (let n = 0; n < CASES; n++) {
      const bytes = [...seeds[Math.floor(next() * seeds.length)]!];
      const edits = 1 + Math.floor(next() * 3);
      for (let e = 0; e < edits; e++) {
        const roll = next();
        const at = Math.floor(next() * Math.max(1, Math.min(bytes.length, 40)));
        if (roll < 0.45) {
          bytes[at] = Math.floor(next() * 256);
        } else if (roll < 0.65) {
          bytes.length = at;
        } else if (roll < 0.85) {
          bytes.splice(
            at,
            0,
            ...Array.from({ length: 1 + Math.floor(next() * 8) }, () =>
              Math.floor(next() * 256),
            ),
          );
        } else {
          bytes.splice(at, 1 + Math.floor(next() * 4));
        }
      }
      const input = new Uint8Array(bytes);
      const { theirs, sync: hit, ours } = await both(input);
      if (hit !== undefined) {
        sync++;
      }
      if (
        JSON.stringify(ours) !== JSON.stringify(theirs) ||
        (hit !== undefined && JSON.stringify(hit) !== JSON.stringify(theirs))
      ) {
        wrong.push({
          bytes: [...input.slice(0, 48)],
          length: input.length,
          theirs,
          ours,
          sync: hit,
        });
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(wrong).toHaveLength(0);
    // The check answered a fair share itself, so the comparison covered it.
    expect(sync).toBeGreaterThan(CASES / 20);
  }, 120_000);

  it("the comparison catches a check that answers what file-type would not (negative control)", async () => {
    // Without the JPEG-LS and animated-PNG exceptions.
    const careless = (bytes: Uint8Array) =>
      bytes[0] === 0xff && bytes[1] === 0xd8
        ? { ext: "jpg", mime: "image/jpeg" }
        : bytes[0] === 0x89 && bytes[1] === 0x50
          ? { ext: "png", mime: "image/png" }
          : sniffCommonType(bytes);
    let caught = 0;
    for (const name of ["jpeg-ls", "png, animated", "png, no IHDR first"]) {
      const bytes = new Uint8Array(FILES[name]!);
      if (
        JSON.stringify(careless(bytes)) !==
        JSON.stringify(await fileTypeFromBuffer(bytes))
      ) {
        caught++;
      }
    }
    expect(caught).toBe(3);
  });

  it("each answer is a fresh object, as file-type's are", () => {
    const bytes = new Uint8Array(FILES.png!);
    const first = sniffCommonType(bytes)!;
    expect(Reflect.set(first, "mime", "changed")).toBe(true);
    expect(sniffCommonType(bytes)).toEqual({ ext: "png", mime: "image/png" });
  });
});

describe("detectFileType loads file-type only for what the check leaves to it", () => {
  /** In a fresh process: upload `bytes` with sniffing on; the type found and whether file-type loaded. */
  async function upload(bytes: number[]) {
    const router = new URL("../lib/BunRouter.ts", import.meta.url).pathname;
    const proc = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { BunRouter } = await import(${JSON.stringify(router)});
const app = new BunRouter();
app.post("/", async (req, res) => {
  const { files } = await req.getMultiParts({ detectFileType: true });
  res.json({ type: [...files.keys()][0]?.validatedMimeType ?? null });
});
const body = new FormData();
body.append("file", new File([new Uint8Array(${JSON.stringify(bytes)})], "upload.bin"));
const { type } = await (await app.fetch("/", { method: "POST", body })).json();
const loaded = Object.keys(require.cache).some((path) => path.includes("/node_modules/file-type/"));
console.log(JSON.stringify({ type, loaded }));`,
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    const result = JSON.parse(await new Response(proc.stdout).text()) as {
      type: unknown;
      loaded: boolean;
    };
    await proc.exited;
    return result;
  }

  it("a PNG, JPEG, GIF or WebP upload never loads it", async () => {
    expect(await upload(FILES.png!)).toEqual({
      type: { ext: "png", mime: "image/png" },
      loaded: false,
    });
    expect(await upload(FILES["jpeg (JFIF)"]!)).toEqual({
      type: { ext: "jpg", mime: "image/jpeg" },
      loaded: false,
    });
  });

  it("another format loads it, and gets its answer (the control)", async () => {
    expect(await upload(FILES.mp4!)).toEqual({
      type: { ext: "mp4", mime: "video/mp4" },
      loaded: true,
    });
  });
});
