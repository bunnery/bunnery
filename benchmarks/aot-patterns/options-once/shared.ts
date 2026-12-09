/** Options resolved once at construction, then read on every call. */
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
export const INPUTS: Partial<Options>[] = [
  { maxAge: 60 },
  { origin: "https://a.example", credentials: true },
  {},
  { methods: "GET" },
];
/** Something with a hot method, built once per input. */
export interface Service {
  run: (i: number) => number;
}
