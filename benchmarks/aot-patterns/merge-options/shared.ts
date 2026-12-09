/** Per-call option merging: user options over defaults, then read. */
export interface Options {
  origin: string;
  maxAge: number;
  credentials: boolean;
  methods: string;
}
export const DEFAULTS: Options = {
  origin: "*",
  maxAge: 600,
  credentials: false,
  methods: "GET,POST",
};
/** What callers pass: four different subsets, as real callers do. */
export const INPUTS: Partial<Options>[] = [
  { maxAge: 60 },
  { origin: "https://a.example", credentials: true },
  {},
  { methods: "GET" },
];
/** The reads a request makes of the merged options. */
export function use(o: Options, i: number): number {
  return (
    o.maxAge + o.origin.length + (o.credentials ? 1 : 0) + o.methods.length + i
  );
}
